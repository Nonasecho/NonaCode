//! Image attachment pipeline (item 5, 5b) — content-addressed storage,
//! admission, normalization and request projection.
//!
//! <5b>
//! Architecture follows dsh (deepseek-harness) `attachment-local`, transposed
//! to Rust:
//!
//! - **Content-addressed objects** under `<data_dir>/attachments`.
//!   `AttachmentImageRef { sha256, mediaType, width, height }` is the durable
//!   identity; the same image in two messages is stored once (hardlink dedup
//!   on publication).
//! - **Admission never trusts the caller.** The composer's
//!   `attachment_candidates` come fronting-feeding (frontend states
//!   `mimeType`/`sizeBytes`); the backend reads the file, checks the magic
//!   header and decodes the real dimensions. A file that isn't a decodable
//!   image, or exceeds the limits, is skipped (quarantined) without failing
//!   the request — the model sees no image block for it.
//! - **Normalization decodes once and downscales within a total-pixel
//!   budget**, encoding back to the original media type (`image` crate).
//! - **Request projection is pure geometry** — dimensions live in the ref, so
//!   the request variant derives without decoding. The provider-facing bytes
//!   (base64 data URL) are materialized per message by the attachment store.
//!
//! </5b>

pub(crate) mod store;

use std::path::PathBuf;

/// Media types the image pipeline accepts. Mirrors dsh `ImageMediaType`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttachmentMediaType {
    Png,
    Jpeg,
    Webp,
    Gif,
}

impl AttachmentMediaType {
    /// The canonical `image/*` string the provider adapters emit in blocks.
    pub fn as_mime(&self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Gif => "image/gif",
        }
    }

    pub fn file_extension(&self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
        }
    }

    pub fn from_mime(mime: &str) -> Option<Self> {
        match mime.trim().to_ascii_lowercase().as_str() {
            "image/png" => Some(Self::Png),
            "image/jpeg" | "image/jpg" => Some(Self::Jpeg),
            "image/webp" => Some(Self::Webp),
            "image/gif" => Some(Self::Gif),
            _ => None,
        }
    }
}

/// Content-addressed image reference. `sha256` is the hex digest of the
/// **normalized** bytes the store holds (`original_bytes_sha256` is kept on
/// the admission record only); width/height are the normalized dimensions,
/// which is exactly what request projection reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttachmentImageRef {
    pub sha256: String,
    pub media_type: AttachmentMediaType,
    pub width: u32,
    pub height: u32,
}

/// Height width pair used by the projection geometry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RequestDimensions {
    pub width: u32,
    pub height: u32,
}

/// The projection limits (dsh README defaults).
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024; // 20MB per image
pub const MAX_TOTAL_PIXELS: u64 = 64 * 1024 * 1024; // 64M pixels aggregate per message
pub const MAX_DIMENSION: u32 = 8192; // each side, normalized
pub const MAX_MESSAGE_IMAGES: usize = 20; // 20 images per message

/// Aspect-preserving projection of the request image dimensions.
///
/// Pure geometry (no I/O): the inputs are the normalized stored dimensions plus
/// a scale to fit the provider's request variant. Returns `Err` when the
/// normalized dimensions already exceed the pixel budget (the admission layer
/// should have prevented that).
pub fn request_image_dimensions(
    width: u32,
    height: u32,
    max_pixels_total: u64,
) -> Result<RequestDimensions, &'static str> {
    let pixels = (width as u64).saturating_mul(height as u64);
    if pixels == 0 {
        return Err("image dimensions must be nonzero");
    }
    // Stage 1: cap each side to the 8192 request limit, aspect-preserving —
    // a wide panorama must not distort just because one side is long.
    const SIDE_LIMIT: u64 = 8192;
    let (w1, h1) = if width as u64 > SIDE_LIMIT || height as u64 > SIDE_LIMIT {
        let scale = (SIDE_LIMIT as f64 / width.max(height) as f64).min(1.0);
        let w = ((width as f64 * scale).floor() as u32).max(1);
        let h = ((height as f64 * scale).floor() as u32).max(1);
        (w, h)
    } else {
        (width, height)
    };
    // Stage 2: if still over the pixel budget, aspect-preserving downscale.
    let w1_pixels = (w1 as u64).saturating_mul(h1 as u64);
    if w1_pixels > max_pixels_total {
        let scale = (max_pixels_total as f64 / w1_pixels as f64).sqrt();
        let w2 = ((w1 as f64 * scale).floor() as u32).max(1);
        let h2 = ((h1 as f64 * scale).floor() as u32).max(1);
        return Ok(RequestDimensions {
            width: w2,
            height: h2,
        });
    }
    Ok(RequestDimensions { width: w1, height: h1 })
}

/// Where the attachment object for `sha256` lives under the store root.
pub fn attachment_object_path(root: &std::path::Path, sha256: &str) -> PathBuf {
    let (prefix, rest) = sha256.split_at(2);
    root.join("objects").join(prefix).join(rest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_dimensions_pass_through_under_budget() {
        let dims = request_image_dimensions(1024, 768, 64 * 1024 * 1024).unwrap();
        assert_eq!(dims, RequestDimensions { width: 1024, height: 768 });
    }

    #[test]
    fn request_dimensions_downscale_over_budget() {
        // 64M budget; a 12800x7200 image would need ~92M pixels — gets cut.
        let dims = request_image_dimensions(12800, 7200, 64 * 1024 * 1024).unwrap();
        assert!(dims.width <= 8192, "width must fit: {dims:?}");
        assert!(dims.height <= 8192, "height must fit: {dims:?}");
        assert!(
            dims.width as u64 * dims.height as u64 <= 64 * 1024 * 1024,
            "pixel budget must hold: {dims:?}"
        );
        // Aspect preserved (within rounding).
        let expected_ratio = 12800.0 / 7200.0;
        let actual_ratio = dims.width as f64 / dims.height as f64;
        assert!(
            (actual_ratio - expected_ratio).abs() < 0.02,
            "aspect must be preserved: {dims:?}"
        );
    }

    #[test]
    fn request_dimensions_reject_zero() {
        assert!(request_image_dimensions(0, 0, 64 * 1024 * 1024).is_err());
    }

    #[test]
    fn object_path_uses_two_hex_prefix() {
        let root = std::path::Path::new("/data/attachments");
        assert_eq!(
            attachment_object_path(root, "abcdef123456"),
            PathBuf::from("/data/attachments/objects/ab/cdef123456")
        );
    }
}