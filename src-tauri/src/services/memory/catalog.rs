use anyhow::{Context, Result};
use rusqlite::Connection;

/// Reads the singleton Memory catalog revision.
///
/// Shared between `services::memory::store` (which owns mutations) and
/// `services::memory_organizer::store` (which reads during apply flows).
/// Both stores target the same `memory_catalog_state` row.
pub fn read_catalog_revision(conn: &Connection) -> Result<i64> {
    conn.query_row(
        "SELECT catalog_revision FROM memory_catalog_state WHERE key = 'singleton'",
        [],
        |row| row.get(0),
    )
    .context("read memory catalog revision")
}

/// Increments the singleton Memory catalog revision.
///
/// Callers usually hold a `Transaction`; `&Transaction` auto-derefs to
/// `&Connection` via rusqlite's `Deref` impl so the call sites stay unchanged.
pub fn bump_catalog_revision(conn: &Connection) -> Result<()> {
    conn.execute(
        "UPDATE memory_catalog_state SET catalog_revision = catalog_revision + 1 WHERE key = 'singleton'",
        [],
    )
    .context("bump memory catalog revision")?;
    Ok(())
}
