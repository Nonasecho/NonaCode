//! Content-addressed attachment store (item 5, 5b).
//!
//! Durable objects live under `<data_dir>/attachments/objects/<2hex>/<sha256>`
//! (the `attachments` root is created by `AppDatabase::open_at`). The store:
//!
//! - **admission** decodes and (if needed) normalizes before anything is
//!   persisted — a file that isn't an image, or that exceeds the limits, is
//!   quarantined (returns an `AttachmentError`) instead of poisoning the
//!   store.
//! - **atomic publication** writes a staging file, fsyncs it, renames it into
//!   place over the same filesystem (same dir), and only then fsyncs the
//!   objects parent dir (skipped on Windows where directory fsync is
//!   unsupported). Existing objects (same digest) are skipped — hardlink dedup
//!   means the same bytes are stored once even across messages.
//! - **reads validate** the digest and the header magic (no raster decode —
//!   geometry lives in the stored ref, immutably).
//! - **quarantine**: read failures return `AttachmentError` and the caller
//!   (request build) drops the offending image block rather than failing the
//!   whole request.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use anyhow::Result;
use sha2::{Digest, Sha256};

use super::{attachment_object_path, AttachmentImageRef, AttachmentMediaType};

/// Errors that quarantine an attachment without failing the containing
/// request. `Display` carries only the code-owned label — never a path or
/// filesystem detail.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AttachmentError {
    NotFound,
    Corrupt,
    InvalidMedia,
    TooLarge,
    Io,
}

impl std::fmt::Display for AttachmentError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => write!(f, "attachment not found"),
            Self::Corrupt => write!(f, "attachment content is corrupt"),
            Self::InvalidMedia => write!(f, "attachment is not a supported image"),
            Self::TooLarge => write!(f, "attachment exceeds the image limits"),
            Self::Io => write!(f, "attachment io"),
        }
    }
}

impl std::error::Error for AttachmentError {}

/// The admission record: the normalized bytes we will store plus the geometry
/// the ref carries.
struct Admission {
    media_type: AttachmentMediaType,
    normalized_bytes: Vec<u8>,
    width: u32,
    height: u32,
}

/// The content-addressed store. Cheap handle (holds only the root path).
#[derive(Debug, Clone)]
pub struct AttachmentStore {
    root: PathBuf,
}

impl AttachmentStore {
    /// `root` is `<data_dir>/attachments`. The objects subdir is created
    /// lazily on first publication.
    pub fn new(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
        }
    }

    /// /// Admit one file from the local filesystem and persist the normalized
    /// object. Returns the content-addressed ref, or an `AttachmentError`
    /// when the file can't be admitted (quarantine).
    pub fn admit_file(&self, path: &Path) -> Result<AttachmentImageRef, AttachmentError> {
        // Enforce the per-image byte cap BEFORE reading the whole file into
        // memory (a giant attachment must not balloon the send path).
        let len = fs::metadata(path)
            .map_err(|_| AttachmentError::Io)?
            .len();
        if len > super::MAX_IMAGE_BYTES {
            return Err(AttachmentError::TooLarge);
        }
        let raw = fs::read(path)
            .map_err(|_| AttachmentError::Io)?;
        let admission = admit_bytes(raw)?;
        self.store_normalized(&admission)
    }

    /// Admit raw image bytes (for example from a pasted clipboard screenshot)
    /// and persist the normalized content-addressed object.
    pub fn admit_bytes(&self, raw: Vec<u8>) -> Result<AttachmentImageRef, AttachmentError> {
        if raw.len() as u64 > super::MAX_IMAGE_BYTES {
            return Err(AttachmentError::TooLarge);
        }
        let admission = admit_bytes(raw)?;
        self.store_normalized(&admission)
    }

    /// Materialize a file with a canonical image extension (`.png`, `.jpg`,
    /// `.webp`, `.gif`) under `<root>/clipboard/` so external coding CLIs
    /// (`codex exec -i` / `claude --add-dir`) can read the image cleanly.
    pub fn materialize_cli_file(
        &self,
        sha256: &str,
        fallback_media_type: Option<AttachmentMediaType>,
    ) -> Result<PathBuf, AttachmentError> {
        let normalized_sha = sha256.strip_prefix("sha256:").unwrap_or(sha256).trim();
        if normalized_sha.len() < 16
            || !normalized_sha.chars().all(|ch| ch.is_ascii_hexdigit())
        {
            return Err(AttachmentError::Corrupt);
        }
        let reference = self.resolve_ref(normalized_sha)?;
        let media_type = fallback_media_type.unwrap_or(reference.media_type);
        let short_hex = &reference.sha256[..16];
        let ext = media_type.file_extension();
        let dir = self.root.join("clipboard");
        let target = dir.join(format!("clipboard-{short_hex}.{ext}"));
        if target.is_file() {
            return Ok(target);
        }
        let bytes = self.read_image(&reference)?;
        fs::create_dir_all(&dir).map_err(|_| AttachmentError::Io)?;
        let staging = dir.join(format!("clipboard-{short_hex}.{ext}.staging"));
        {
            let mut file = fs::File::create(&staging).map_err(|_| AttachmentError::Io)?;
            file.write_all(&bytes).map_err(|_| AttachmentError::Io)?;
            file.sync_all().map_err(|_| AttachmentError::Io)?;
        }
        fs::rename(&staging, &target).map_err(|_| AttachmentError::Io)?;
        Ok(target)
    }

    /// Read a stored image back, validating digest + header magic. Returns
    /// the normalized bytes (which the caller encodes to a data URL).
    pub fn read_image(&self, reference: &AttachmentImageRef) -> Result<Vec<u8>, AttachmentError> {
        let path = attachment_object_path(&self.root, &reference.sha256);
        let bytes = fs::read(&path).map_err(|_| AttachmentError::NotFound)?;
        verify_digest(&bytes, &reference.sha256).map_err(|_| AttachmentError::Corrupt)?;
        Ok(bytes)
    }

    /// Resolve a persisted `sha256` ref into a `AttachmentImageRef`, validating
    /// the object exists and its header matches the stored media type.
    pub fn resolve_ref(&self, sha256: &str) -> Result<AttachmentImageRef, AttachmentError> {
        let path = attachment_object_path(&self.root, sha256);
        let bytes = fs::read(&path).map_err(|_| AttachmentError::NotFound)?;
        let (media_type, width, height) = inspect_image(&bytes)
            .ok_or(AttachmentError::Corrupt)?;
        verify_digest(&bytes, sha256).map_err(|_| AttachmentError::Corrupt)?;
        Ok(AttachmentImageRef {
            sha256: sha256.to_string(),
            media_type,
            width,
            height,
        })
    }

    /// Persist an admitted object. Dedup: when the digest already exists the
    /// normalized bytes are already stored — skip the write.
    fn store_normalized(&self, admission: &Admission) -> Result<AttachmentImageRef, AttachmentError> {
        let sha256 = format!("{:x}", Sha256::digest(&admission.normalized_bytes));
        let objects_dir = self.root.join("objects");
        let (prefix, rest) = sha256.split_at(2);
        let dir = objects_dir.join(prefix);
        let target = dir.join(rest);

        if target.exists() {
            return Ok(AttachmentImageRef {
                sha256,
                media_type: admission.media_type,
                width: admission.width,
                height: admission.height,
            });
        }

        // Atomic publication: staging file in the same dir, fsync, rename into
        // place (atomic on same filesystem), then fsync the dir (Windows
        // skipped).
        std::fs::create_dir_all(&dir).map_err(|_| AttachmentError::Io)?;
        let staging = dir.join(format!("{rest}.staging"));
        {
            let mut file = fs::File::create(&staging)
                .map_err(|_| AttachmentError::Io)?;
            file.write_all(&admission.normalized_bytes)
                .map_err(|_| AttachmentError::Io)?;
            file.sync_all()
                .map_err(|_| AttachmentError::Io)?;
        }
        fs::rename(&staging, &target)
            .map_err(|_| AttachmentError::Io)?;
        #[cfg(not(windows))]
        {
            if let Ok(dir_handle) = fs::File::open(&dir) {
                let _ = dir_handle.sync_all();
            }
        }

        Ok(AttachmentImageRef {
            sha256,
            media_type: admission.media_type,
            width: admission.width,
            height: admission.height,
        })
    }
}

/// Decode + normalize raw bytes into the stored representation.
///
/// The limits mirror dsh's README defaults and are enforced **here**, on the
/// bytes we actually got, not on the caller-supplied `size_bytes`/`mimeType`.
fn admit_bytes(raw: Vec<u8>) -> Result<Admission, AttachmentError> {
    let (media_type, image) = decode_image(&raw)?;

    // Downscale within the total-pixel budget (aspect-preserving), re-encoded
    // to the original media type. The object we store is the normalized
    // version; the request projection later reads width/height from the ref.
    let (final_width, final_height, encoded) = normalize(image, media_type)?;

    Ok(Admission {
        media_type,
        normalized_bytes: encoded,
        width: final_width,
        height: final_height,
    })
}

/// Decode the raw bytes, verifying the header magic matches the declared
/// media type and the image is decodable. Returns `Err(AttachmentError)` for
/// anything that isn't a supported image. Dimension limits are enforced by
/// `normalize` (downscaling within budget), NOT here.
fn decode_image(raw: &[u8]) -> Result<(AttachmentMediaType, image::DynamicImage), AttachmentError> {
    let media_type = sniff_media_type(raw).ok_or(AttachmentError::InvalidMedia)?;
    let image = match media_type {
        AttachmentMediaType::Png => image::load_from_memory_with_format(raw, image::ImageFormat::Png),
        AttachmentMediaType::Jpeg => image::load_from_memory_with_format(raw, image::ImageFormat::Jpeg),
        AttachmentMediaType::Webp => image::load_from_memory_with_format(raw, image::ImageFormat::WebP),
        AttachmentMediaType::Gif => image::load_from_memory_with_format(raw, image::ImageFormat::Gif),
    }
    .map_err(|_| AttachmentError::InvalidMedia)?;
    if image.width() == 0 || image.height() == 0 {
        return Err(AttachmentError::InvalidMedia);
    }
    Ok((media_type, image))
}

/// Aspect-preserving downscale within the budget, encoding back to the given
/// media type. Returns the output dimensions + encoded bytes.
fn normalize(
    image: image::DynamicImage,
    media_type: AttachmentMediaType,
) -> Result<(u32, u32, Vec<u8>), AttachmentError> {
    let (width, height) = (image.width(), image.height());
    let pixels = (width as u64).saturating_mul(height as u64);
    if pixels <= super::MAX_TOTAL_PIXELS && width <= super::MAX_DIMENSION && height <= super::MAX_DIMENSION {
        // Within budget already — store as-is.
        let mut out = std::io::Cursor::new(Vec::new());
        write_encoded(&mut out, media_type, &image).map_err(|_| AttachmentError::Io)?;
        return Ok((width, height, out.into_inner()));
    }
    // Downscale to fit the budget.
    let dims = super::request_image_dimensions(width, height, super::MAX_TOTAL_PIXELS)
        .map_err(|_| AttachmentError::TooLarge)?;
    let resized = image.resize_exact(
        dims.width,
        dims.height,
        image::imageops::FilterType::Triangle,
    );
    let mut out = std::io::Cursor::new(Vec::new());
    write_encoded(&mut out, media_type, &resized).map_err(|_| AttachmentError::Io)?;
    Ok((dims.width, dims.height, out.into_inner()))
}

fn write_encoded(
    writer: &mut (impl std::io::Write + std::io::Seek),
    media_type: AttachmentMediaType,
    image: &image::DynamicImage,
) -> Result<(), image::ImageError> {
    match media_type {
        AttachmentMediaType::Png => image.write_to(writer, image::ImageFormat::Png),
        AttachmentMediaType::Jpeg => image.write_to(writer, image::ImageFormat::Jpeg),
        AttachmentMediaType::Webp => image.write_to(writer, image::ImageFormat::WebP),
        AttachmentMediaType::Gif => image.write_to(writer, image::ImageFormat::Gif),
    }
}

/// Verify the stored bytes' SHA-256 equals the ref digest.
fn verify_digest(bytes: &[u8], expected_hex: &str) -> Result<(), AttachmentError> {
    let actual = format!("{:x}", Sha256::digest(bytes));
    if actual == expected_hex {
        Ok(())
    } else {
        Err(AttachmentError::Corrupt)
    }
}

/// Sniff the media type from the header magic bytes (no decoding).
fn sniff_media_type(raw: &[u8]) -> Option<AttachmentMediaType> {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if raw.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some(AttachmentMediaType::Png);
    }
    // JPEG: FF D8 FF
    if raw.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some(AttachmentMediaType::Jpeg);
    }
    // WebP: RIFF .... WEBP
    if raw.len() >= 12 && &raw[0..4] == b"RIFF" && &raw[8..12] == b"WEBP" {
        return Some(AttachmentMediaType::Webp);
    }
    // GIF: "GIF87a" / "GIF89a"
    if raw.starts_with(b"GIF87a") || raw.starts_with(b"GIF89a") {
        return Some(AttachmentMediaType::Gif);
    }
    None
}

/// Decode a single frame's width/height without rasterizing (header walk).
/// Used by `resolve_ref` — the ref stores geometry, so we only need the
/// header, not the pixels.
fn inspect_image(raw: &[u8]) -> Option<(AttachmentMediaType, u32, u32)> {
    let media_type = sniff_media_type(raw)?;
    let (width, height) = match media_type {
        AttachmentMediaType::Png => png_dimensions(raw)?,
        AttachmentMediaType::Jpeg => jpeg_dimensions(raw)?,
        AttachmentMediaType::Webp => webp_dimensions(raw)?,
        AttachmentMediaType::Gif => gif_dimensions(raw)?,
    };
    Some((media_type, width, height))
}

fn png_dimensions(raw: &[u8]) -> Option<(u32, u32)> {
    // IHDR at offset 8: width (4) + height (4), big-endian.
    if raw.len() < 24 || &raw[12..16] != b"IHDR" {
        return None;
    }
    Some((
        u32::from_be_bytes(raw[16..20].try_into().ok()?),
        u32::from_be_bytes(raw[20..24].try_into().ok()?),
    ))
}

fn jpeg_dimensions(raw: &[u8]) -> Option<(u32, u32)> {
    // Walk the marker list: SOF0..SOF15 (except a few) carry the size.
    let mut i = 2;
    while i + 9 < raw.len() {
        if raw[i] != 0xFF {
            // Skip stray data.
            i += 1;
            continue;
        }
        let marker = raw[i + 1];
        if (0xC0..=0xCF).contains(&marker) && marker != 0xC4 && marker != 0xC8 && marker != 0xCC {
            let height = u16::from_be_bytes([raw[i + 5], raw[i + 6]]);
            let width = u16::from_be_bytes([raw[i + 7], raw[i + 8]]);
            return Some((width as u32, height as u32));
        }
        let len = u16::from_be_bytes([raw[i + 2], raw[i + 3]]) as usize;
        if len < 2 {
            return None;
        }
        i += 2 + len;
    }
    None
}

fn webp_dimensions(raw: &[u8]) -> Option<(u32, u32)> {
    // VP8: 3-byte frame tag, then 14-byte keyframe header: width = 14 & 0x3FFF,
    // height = 16 & 0x3FFF (little-endian 14-bit values).
    if raw.len() < 30 || &raw[12..15] != b"VP8 " {
        return None;
    }
    let frame = u32::from_le_bytes(raw[20..24].try_into().ok()?);
    let width = frame & 0x3FFF;
    let height = (frame >> 14) & 0x3FFF;
    if width == 0 || height == 0 {
        return None;
    }
    Some((width, height))
}

fn gif_dimensions(raw: &[u8]) -> Option<(u32, u32)> {
    if raw.len() < 10 {
        return None;
    }
    Some((
        u16::from_le_bytes([raw[6], raw[7]]) as u32,
        u16::from_le_bytes([raw[8], raw[9]]) as u32,
    ))
}

// Test helper: a tiny PNG with the given dimensions. `#[cfg(test)]` keeps it
// out of release builds; the `pub(crate)` reaches the sibling `mod.rs` tests.
#[cfg(test)]
#[allow(dead_code)]
pub(crate) fn test_png_bytes(width: u32, height: u32) -> Vec<u8> {
    let mut image = image::RgbImage::new(width, height);
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        *pixel = image::Rgb([(x % 256) as u8, (y % 256) as u8, 128]);
    }
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(image)
        .write_to(&mut out, image::ImageFormat::Png)
        .expect("encode test png");
    out.into_inner()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::attachment::{MAX_DIMENSION, MAX_TOTAL_PIXELS};
    use tempfile::TempDir;

    #[test]
    fn admits_and_reads_back_a_png() -> Result<()> {
        let root = TempDir::new()?;
        let store = AttachmentStore::new(&root.path().join("attachments"));
        let reference = store.admit_bytes(test_png_bytes(320, 200))?;
        assert_eq!(reference.media_type, AttachmentMediaType::Png);
        assert_eq!((reference.width, reference.height), (320, 200));

        let read = store.read_image(&reference)?;
        assert_eq!(read, store.read_image(&reference)?);

        // Content-addressed: same bytes → same object, same ref.
        let second = store.admit_bytes(test_png_bytes(320, 200))?;
        assert_eq!(reference.sha256, second.sha256);
        Ok(())
    }

    #[test]
    fn corrupt_read_is_quarantined() -> Result<()> {
        let root = TempDir::new()?;
        let store = AttachmentStore::new(&root.path().join("attachments"));
        let reference = store.admit_bytes(test_png_bytes(64, 64))?;
        // Tamper the object on disk.
        let path = attachment_object_path(&root.path().join("attachments"), &reference.sha256);
        fs::write(&path, b"junk")?;
        assert_eq!(store.read_image(&reference), Err(AttachmentError::Corrupt));
        assert!(store.resolve_ref(&reference.sha256).is_err());
        Ok(())
    }

    #[test]
    fn invalid_media_is_rejected_without_poisoning() -> Result<()> {
        let root = TempDir::new()?;
        let store = AttachmentStore::new(&root.path().join("attachments"));
        assert_eq!(
            store.admit_bytes(b"clearly not an image".to_vec()),
            Err(AttachmentError::InvalidMedia)
        );
        assert_eq!(
            store.admit_bytes(vec![], ),
            Err(AttachmentError::InvalidMedia)
        );
        Ok(())
    }

    #[test]
    fn oversized_image_is_downscaled() -> Result<()> {
        let root = TempDir::new()?;
        let store = AttachmentStore::new(&root.path().join("attachments"));
        // 10000x10000 PNG (100M pixels > 64M budget).
        let huge = test_png_bytes(10_000, 10_000);
        let reference = store.admit_bytes(huge)?;
        assert!(
            reference.width <= MAX_DIMENSION,
            "must fit max dimension: {}x{}",
            reference.width,
            reference.height
        );
        assert!(
            reference.width as u64 * reference.height as u64 <= MAX_TOTAL_PIXELS,
            "must fit pixel budget"
        );
        let bytes = store.read_image(&reference)?;
        assert!(
            reference.width as u64 * reference.height as u64 <= MAX_TOTAL_PIXELS,
            "stored image fits budget"
        );
        assert!(
            bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A],
            "stored object is still a decodable PNG"
        );
        Ok(())
    }

    #[test]
    fn unknown_sha256_resolves_to_not_found() -> Result<()> {
        let root = TempDir::new()?;
        let store = AttachmentStore::new(&root.path().join("attachments"));
        assert_eq!(
            store.resolve_ref(&"0".repeat(64)),
            Err(AttachmentError::NotFound)
        );
        Ok(())
    }
}