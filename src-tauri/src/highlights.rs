//! Highlights on a paper's pages (FR-03.1, FR-03.2) and the library's highlight
//! categories (FR-08.6).
//!
//! A highlight keeps its page, its category, the selected text, and where it is on the
//! page as rectangles in shares (0 to 1) of the page's width and height, as the page
//! is shown (its own rotation applied). Shares do not depend on the zoom, so a
//! highlight sits on the same words at every zoom level.
//!
//! Each library has 1 to 8 categories, each with a name and a color of a fixed palette
//! of 8 (T-61), managed in Settings (T-62). The functions here check the rules first so
//! the UI can explain them; the schema enforces them as well (migration 002).
//! Deleting a category never deletes a highlight: its highlights are moved to another
//! category in the same transaction.
//!
//! Every function receives the connection of the open library from
//! `libraries::library_for_*` (FR-14.4). Nothing here touches `paper.decision`.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::libraries::{ErrorCode, LibraryError};

/// The palette (PRD 7a). Each color is used by one category of a library at most.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PaletteColor {
    Green,
    Red,
    Blue,
    Yellow,
    Purple,
    Orange,
    Pink,
    Gray,
}

impl PaletteColor {
    pub const ALL: [PaletteColor; 8] = [
        PaletteColor::Green,
        PaletteColor::Red,
        PaletteColor::Blue,
        PaletteColor::Yellow,
        PaletteColor::Purple,
        PaletteColor::Orange,
        PaletteColor::Pink,
        PaletteColor::Gray,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            PaletteColor::Green => "green",
            PaletteColor::Red => "red",
            PaletteColor::Blue => "blue",
            PaletteColor::Yellow => "yellow",
            PaletteColor::Purple => "purple",
            PaletteColor::Orange => "orange",
            PaletteColor::Pink => "pink",
            PaletteColor::Gray => "gray",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|color| color.as_str() == text)
    }
}

/// A highlight category of the library, as the UI gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HighlightCategory {
    pub id: String,
    pub label: String,
    pub color: PaletteColor,
    pub sort_order: i64,
}

/// An area of the page: left edge, top edge, width, and height, as shares of the page.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A highlight as the UI gets it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Highlight {
    pub id: String,
    /// 1-based.
    pub page: u32,
    pub category_id: String,
    pub text: String,
    pub rects: Vec<Rect>,
    pub note: String,
    pub extraction_tag_id: Option<String>,
    pub created_at: String,
}

/// What the reader sends when the user picks a category for a selection.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewHighlight {
    pub page: u32,
    pub category_id: String,
    pub text: String,
    pub rects: Vec<Rect>,
}

/// The parts of a highlight the user can change in the Highlights tab (FR-03.3). All
/// of them are sent every time. Page, text, and position never change.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HighlightEdit {
    pub category_id: String,
    /// `None` is "No tag".
    pub extraction_tag_id: Option<String>,
    pub note: String,
}

/// An extraction tag of the library, for the tag choice of a highlight. Tags are
/// managed in `criteria.rs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ExtractionTag {
    pub id: String,
    pub label: String,
}

/// More rectangles than this is not a selection of text on one page.
const MAX_RECTS: usize = 2000;

/// Room for rounding at the page edges.
const EDGE: f64 = 1e-6;

fn invalid(detail: &str) -> LibraryError {
    LibraryError::new(ErrorCode::Other, format!("invalid highlight: {detail}"))
}

/// Also checks the highlights of a backup (`backup.rs`).
pub(crate) fn check(new: &NewHighlight) -> Result<(), LibraryError> {
    if new.page < 1 {
        return Err(invalid("page must be 1 or more"));
    }
    if new.text.trim().is_empty() {
        return Err(invalid("no text"));
    }
    if new.rects.is_empty() || new.rects.len() > MAX_RECTS {
        return Err(invalid("wrong number of rectangles"));
    }
    let inside = |r: &Rect| {
        [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite())
            && r.x >= -EDGE
            && r.y >= -EDGE
            && r.w > 0.0
            && r.h > 0.0
            && r.x + r.w <= 1.0 + EDGE
            && r.y + r.h <= 1.0 + EDGE
    };
    if !new.rects.iter().all(inside) {
        return Err(invalid("a rectangle is outside the page"));
    }
    Ok(())
}

/// The library's highlight categories, in their order (FR-03.1).
/// A row with a color this version does not know is left out.
pub fn list_categories(conn: &Connection) -> Result<Vec<HighlightCategory>, LibraryError> {
    let mut stmt = conn.prepare("SELECT id, label, color, sort_order FROM highlight_category ORDER BY sort_order, rowid")?;
    let rows = stmt.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))
    })?;
    let mut categories = Vec::new();
    for row in rows {
        let (id, label, color, sort_order) = row?;
        match PaletteColor::parse(&color) {
            Some(color) => categories.push(HighlightCategory { id, label, color, sort_order }),
            None => eprintln!("highlight category {id} has an unknown color and is not shown"),
        }
    }
    Ok(categories)
}

fn exists(conn: &Connection, sql: &str, id: &str) -> Result<bool, LibraryError> {
    Ok(conn.query_row(sql, [id], |r| r.get::<_, i64>(0)).optional()?.is_some())
}

const CATEGORY_EXISTS: &str = "SELECT 1 FROM highlight_category WHERE id = ?1";

/// A library has at most this many categories, one per palette color (FR-08.6).
pub const MAX_CATEGORIES: usize = PaletteColor::ALL.len();

fn category_count(conn: &Connection) -> Result<usize, LibraryError> {
    Ok(conn.query_row("SELECT count(*) FROM highlight_category", [], |r| r.get::<_, i64>(0))? as usize)
}

/// The name as stored, after checking that it is filled in and that no other category
/// has it. Names are compared like the database does: without the spaces around them
/// and whatever their letter case. `except` is the category being renamed.
fn checked_category<'a>(
    conn: &Connection,
    label: &'a str,
    color: PaletteColor,
    except: Option<&str>,
) -> Result<&'a str, LibraryError> {
    let label = label.trim();
    if label.is_empty() {
        return Err(invalid("a category needs a name"));
    }
    let taken = |sql: &str, value: &str| -> Result<bool, LibraryError> {
        Ok(conn.query_row(sql, params![value, except], |r| r.get::<_, i64>(0)).optional()?.is_some())
    };
    if taken("SELECT 1 FROM highlight_category WHERE lower(trim(label)) = lower(?1) AND id IS NOT ?2", label)? {
        return Err(LibraryError::new(ErrorCode::DuplicateName, "another category has this name"));
    }
    // The UI only offers free colors.
    if taken("SELECT 1 FROM highlight_category WHERE color = ?1 AND id IS NOT ?2", color.as_str())? {
        return Err(invalid("another category has this color"));
    }
    Ok(label)
}

/// Adds a category at the end of the list and returns it (FR-08.6).
pub fn add_category(conn: &Connection, label: &str, color: PaletteColor) -> Result<HighlightCategory, LibraryError> {
    if category_count(conn)? >= MAX_CATEGORIES {
        return Err(invalid("a library has at most 8 categories"));
    }
    let label = checked_category(conn, label, color, None)?;
    let (id, sort_order) = conn.query_row(
        "INSERT INTO highlight_category (label, color, sort_order)
         VALUES (?1, ?2, (SELECT coalesce(max(sort_order), -1) + 1 FROM highlight_category))
         RETURNING id, sort_order",
        params![label, color.as_str()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(HighlightCategory { id, label: label.to_string(), color, sort_order })
}

/// Renames a category and changes its color (FR-08.6). Its highlights follow, since
/// they refer to the category, not to the color.
pub fn update_category(conn: &Connection, id: &str, label: &str, color: PaletteColor) -> Result<(), LibraryError> {
    let label = checked_category(conn, label, color, Some(id))?;
    let changed = conn.execute(
        "UPDATE highlight_category SET label = ?1, color = ?2 WHERE id = ?3",
        params![label, color.as_str(), id],
    )?;
    if changed == 0 {
        return Err(invalid("no such category"));
    }
    Ok(())
}

/// Puts the categories in the order of `ids`, which must name each of them exactly once.
/// This is also the order of the highlight popover and its keys 1–8 (FR-03.1).
pub fn reorder_categories(conn: &Connection, ids: &[String]) -> Result<(), LibraryError> {
    let transaction = conn.unchecked_transaction()?;
    let mut stored: Vec<String> = transaction
        .prepare("SELECT id FROM highlight_category")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut wanted = ids.to_vec();
    stored.sort();
    wanted.sort();
    if stored != wanted {
        return Err(invalid("the order does not match the categories"));
    }
    {
        let mut update = transaction.prepare("UPDATE highlight_category SET sort_order = ?1 WHERE id = ?2")?;
        for (position, id) in ids.iter().enumerate() {
            update.execute(params![position as i64, id])?;
        }
    }
    transaction.commit()?;
    Ok(())
}

/// How many highlights, of all papers, have this category.
pub fn category_uses(conn: &Connection, id: &str) -> Result<u32, LibraryError> {
    Ok(conn.query_row("SELECT count(*) FROM highlight WHERE highlight_category_id = ?1", [id], |r| r.get(0))?)
}

/// Deletes a category the user has confirmed deleting (O-10). Its highlights are first
/// moved to `move_to`, in the same transaction, so none is ever lost (FR-08.6): when
/// the category is in use and `move_to` is missing, is the category itself, or does
/// not exist, nothing changes. The last category cannot be deleted. Deleting one that
/// is already gone is fine.
pub fn delete_category(conn: &Connection, id: &str, move_to: Option<&str>) -> Result<(), LibraryError> {
    let transaction = conn.unchecked_transaction()?;
    if !exists(&transaction, CATEGORY_EXISTS, id)? {
        return Ok(());
    }
    if category_count(&transaction)? <= 1 {
        return Err(invalid("the last category cannot be deleted"));
    }
    if category_uses(&transaction, id)? > 0 {
        let target = move_to.filter(|target| *target != id).ok_or_else(|| invalid("the category is in use"))?;
        if !exists(&transaction, CATEGORY_EXISTS, target)? {
            return Err(invalid("no category to move the highlights to"));
        }
        transaction.execute(
            "UPDATE highlight SET highlight_category_id = ?1 WHERE highlight_category_id = ?2",
            [target, id],
        )?;
    }
    transaction.execute("DELETE FROM highlight_category WHERE id = ?1", [id])?;
    transaction.commit()?;
    Ok(())
}

/// The library's extraction tags, in their order (FR-08.2).
pub fn list_tags(conn: &Connection) -> Result<Vec<ExtractionTag>, LibraryError> {
    let mut stmt = conn.prepare("SELECT id, label FROM extraction_tag ORDER BY sort_order, rowid")?;
    let rows = stmt.query_map([], |r| Ok(ExtractionTag { id: r.get(0)?, label: r.get(1)? }))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Saves the category, tag, and note of a highlight (FR-03.3).
pub fn update_highlight(conn: &Connection, highlight_id: &str, edit: &HighlightEdit) -> Result<(), LibraryError> {
    if !exists(conn, CATEGORY_EXISTS, &edit.category_id)? {
        return Err(invalid("no such category"));
    }
    if let Some(tag) = &edit.extraction_tag_id
        && !exists(conn, "SELECT 1 FROM extraction_tag WHERE id = ?1", tag)?
    {
        return Err(invalid("no such tag"));
    }
    let changed = conn.execute(
        "UPDATE highlight SET highlight_category_id = ?1, extraction_tag_id = ?2, note = ?3 WHERE id = ?4",
        params![edit.category_id, edit.extraction_tag_id, edit.note, highlight_id],
    )?;
    if changed == 0 {
        return Err(invalid("no such highlight"));
    }
    Ok(())
}

/// Deletes one highlight and its note (FR-03.3). The UI has asked the user to confirm
/// (O-10). Deleting one that is already gone is fine.
pub fn delete_highlight(conn: &Connection, highlight_id: &str) -> Result<(), LibraryError> {
    conn.execute("DELETE FROM highlight WHERE id = ?1", [highlight_id])?;
    Ok(())
}

/// Saves a new highlight on a paper and returns it.
pub fn add_highlight(conn: &Connection, paper_id: &str, new: &NewHighlight) -> Result<Highlight, LibraryError> {
    check(new)?;
    if !exists(conn, "SELECT 1 FROM paper WHERE id = ?1", paper_id)? {
        return Err(LibraryError::new(ErrorCode::Other, format!("no paper with id {paper_id}")));
    }
    if !exists(conn, CATEGORY_EXISTS, &new.category_id)? {
        return Err(invalid("no such category"));
    }
    let rects = serde_json::to_string(&new.rects).map_err(|e| invalid(&e.to_string()))?;
    let id: String = conn.query_row(
        "INSERT INTO highlight (paper_id, page, highlight_category_id, text, rects)
         VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id",
        params![paper_id, new.page, new.category_id, new.text.trim(), rects],
        |r| r.get(0),
    )?;
    list_highlights(conn, paper_id)?
        .into_iter()
        .find(|highlight| highlight.id == id)
        .ok_or_else(|| invalid("not found after saving"))
}

/// The highlights of a paper, by page, then oldest first (FR-03.4).
/// A row whose rectangles cannot be read is left out instead of failing the whole list.
pub fn list_highlights(conn: &Connection, paper_id: &str) -> Result<Vec<Highlight>, LibraryError> {
    let mut stmt = conn.prepare(
        "SELECT id, page, highlight_category_id, text, rects, note, extraction_tag_id, created_at
         FROM highlight WHERE paper_id = ?1 ORDER BY page, created_at, rowid",
    )?;
    let rows = stmt.query_map([paper_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, u32>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, Option<String>>(6)?,
            r.get::<_, String>(7)?,
        ))
    })?;
    let mut highlights = Vec::new();
    for row in rows {
        let (id, page, category_id, text, rects, note, extraction_tag_id, created_at) = row?;
        let Ok(rects) = serde_json::from_str::<Vec<Rect>>(&rects) else {
            eprintln!("highlight {id} could not be read and is not shown");
            continue;
        };
        highlights.push(Highlight { id, page, category_id, text, rects, note, extraction_tag_id, created_at });
    }
    Ok(highlights)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::library::create_library;

    fn library_with_paper() -> (tempfile::TempDir, Connection, String) {
        let dir = tempfile::tempdir().unwrap();
        let conn = create_library(dir.path(), "R").unwrap();
        let id = conn.query_row("INSERT INTO paper DEFAULT VALUES RETURNING id", [], |r| r.get(0)).unwrap();
        (dir, conn, id)
    }

    /// The id of the library's category with this color.
    fn category(conn: &Connection, color: PaletteColor) -> String {
        list_categories(conn).unwrap().into_iter().find(|c| c.color == color).unwrap().id
    }

    fn new(conn: &Connection, page: u32, color: PaletteColor, rects: Vec<Rect>) -> NewHighlight {
        NewHighlight { page, category_id: category(conn, color), text: "  Feed conversion ratio was 1.4  ".into(), rects }
    }

    const LINE: Rect = Rect { x: 0.12, y: 0.31, w: 0.5, h: 0.018 };

    #[test]
    fn lists_the_default_categories_in_order() {
        let (_dir, conn, _) = library_with_paper();
        let listed: Vec<(String, PaletteColor)> =
            list_categories(&conn).unwrap().into_iter().map(|c| (c.label, c.color)).collect();
        assert_eq!(
            listed,
            [
                ("Inclusion".to_string(), PaletteColor::Green),
                ("Exclusion".to_string(), PaletteColor::Red),
                ("Method".to_string(), PaletteColor::Blue),
                ("Result".to_string(), PaletteColor::Yellow),
            ]
        );
    }

    #[test]
    fn the_palette_matches_the_schema() {
        // Every palette color can be stored, and the names sent to the UI are the stored ones.
        let (_dir, conn, _) = library_with_paper();
        conn.execute("DELETE FROM highlight_category WHERE color <> 'green'", []).unwrap();
        for (index, color) in PaletteColor::ALL.iter().enumerate().skip(1) {
            conn.execute(
                "INSERT INTO highlight_category (label, color, sort_order) VALUES (?1, ?2, ?3)",
                params![format!("C{index}"), color.as_str(), index as i64],
            )
            .unwrap();
            assert_eq!(serde_json::to_value(color).unwrap(), color.as_str());
        }
        assert_eq!(list_categories(&conn).unwrap().len(), 8);
    }

    #[test]
    fn saves_and_lists_a_highlight_with_its_page_category_position_and_text() {
        let (_dir, conn, paper) = library_with_paper();
        let blue = category(&conn, PaletteColor::Blue);
        let saved = add_highlight(&conn, &paper, &new(&conn, 4, PaletteColor::Blue, vec![LINE])).unwrap();
        assert_eq!(saved.page, 4);
        assert_eq!(saved.category_id, blue);
        assert_eq!(saved.text, "Feed conversion ratio was 1.4");
        assert_eq!(saved.rects, [LINE]);
        assert_eq!(saved.note, "");
        assert_eq!(saved.extraction_tag_id, None);
        assert_eq!(list_highlights(&conn, &paper).unwrap(), [saved]);
    }

    #[test]
    fn stays_after_the_library_is_opened_again() {
        let (dir, conn, paper) = library_with_paper();
        let saved = add_highlight(&conn, &paper, &new(&conn, 2, PaletteColor::Green, vec![LINE])).unwrap();
        drop(conn);
        let conn = crate::db::library::open_library(dir.path()).unwrap().conn;
        assert_eq!(list_highlights(&conn, &paper).unwrap(), [saved]);
    }

    #[test]
    fn lists_by_page_and_only_for_the_paper() {
        let (_dir, conn, paper) = library_with_paper();
        let other: String = conn.query_row("INSERT INTO paper DEFAULT VALUES RETURNING id", [], |r| r.get(0)).unwrap();
        add_highlight(&conn, &paper, &new(&conn, 5, PaletteColor::Red, vec![LINE])).unwrap();
        add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Yellow, vec![LINE])).unwrap();
        add_highlight(&conn, &other, &new(&conn, 3, PaletteColor::Green, vec![LINE])).unwrap();
        let pages: Vec<u32> = list_highlights(&conn, &paper).unwrap().iter().map(|h| h.page).collect();
        assert_eq!(pages, [1, 5]);
    }

    #[test]
    fn reads_what_the_ui_sends() {
        let parsed: NewHighlight = serde_json::from_str(
            r#"{"page":1,"categoryId":"abc","text":"t","rects":[{"x":0,"y":0,"w":1,"h":1}]}"#,
        )
        .unwrap();
        assert_eq!(parsed.category_id, "abc");
    }

    #[test]
    fn refuses_highlights_that_are_not_on_the_page_or_without_a_category() {
        let (_dir, conn, paper) = library_with_paper();
        let red = |page, rects| new(&conn, page, PaletteColor::Red, rects);
        let bad = [
            red(0, vec![LINE]),
            red(1, vec![]),
            red(1, vec![Rect { x: 0.9, y: 0.1, w: 0.2, h: 0.02 }]),
            red(1, vec![Rect { x: -0.1, y: 0.1, w: 0.2, h: 0.02 }]),
            red(1, vec![Rect { x: 0.1, y: 0.1, w: 0.0, h: 0.02 }]),
            red(1, vec![Rect { x: f64::NAN, y: 0.1, w: 0.2, h: 0.02 }]),
            red(1, vec![LINE; MAX_RECTS + 1]),
            NewHighlight { text: " \n ".into(), ..red(1, vec![LINE]) },
            NewHighlight { category_id: "no-such-category".into(), ..red(1, vec![LINE]) },
        ];
        for highlight in &bad {
            assert!(add_highlight(&conn, &paper, highlight).is_err(), "{highlight:?}");
        }
        assert!(add_highlight(&conn, "no-such-paper", &red(1, vec![LINE])).is_err());
        assert!(list_highlights(&conn, &paper).unwrap().is_empty());
        // The whole page is fine.
        let page = Rect { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
        assert!(add_highlight(&conn, &paper, &red(1, vec![page])).is_ok());
    }

    #[test]
    fn adding_a_highlight_never_changes_the_decision() {
        // Rule 1 of CLAUDE.md: only the user's own decision action changes it.
        let (_dir, conn, paper) = library_with_paper();
        conn.execute("UPDATE paper SET decision = 'include' WHERE id = ?1", [&paper]).unwrap();
        let before: String =
            conn.query_row("SELECT decision || last_page || text_status FROM paper", [], |r| r.get(0)).unwrap();
        add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Red, vec![LINE])).unwrap();
        let after: String =
            conn.query_row("SELECT decision || last_page || text_status FROM paper", [], |r| r.get(0)).unwrap();
        assert_eq!(before, after);
    }

    fn add_tag(conn: &Connection, label: &str, order: i64) -> String {
        conn.query_row(
            "INSERT INTO extraction_tag (label, sort_order) VALUES (?1, ?2) RETURNING id",
            params![label, order],
            |r| r.get(0),
        )
        .unwrap()
    }

    #[test]
    fn lists_tags_in_their_order() {
        let (_dir, conn, _) = library_with_paper();
        assert!(list_tags(&conn).unwrap().is_empty());
        add_tag(&conn, "Sample size", 1);
        add_tag(&conn, "FCR", 0);
        let labels: Vec<String> = list_tags(&conn).unwrap().into_iter().map(|t| t.label).collect();
        assert_eq!(labels, ["FCR", "Sample size"]);
    }

    #[test]
    fn changes_only_the_category_tag_and_note() {
        let (dir, conn, paper) = library_with_paper();
        let tag = add_tag(&conn, "FCR", 0);
        let saved = add_highlight(&conn, &paper, &new(&conn, 2, PaletteColor::Green, vec![LINE])).unwrap();
        let other = add_highlight(&conn, &paper, &new(&conn, 3, PaletteColor::Green, vec![LINE])).unwrap();
        let edit = HighlightEdit {
            category_id: category(&conn, PaletteColor::Red),
            extraction_tag_id: Some(tag.clone()),
            note: "  Table 3, see [#46]\n".into(),
        };
        update_highlight(&conn, &saved.id, &edit).unwrap();
        drop(conn);
        let conn = crate::db::library::open_library(dir.path()).unwrap().conn;

        let expected = Highlight {
            category_id: edit.category_id.clone(),
            extraction_tag_id: Some(tag),
            note: edit.note.clone(),
            ..saved.clone()
        };
        assert_eq!(list_highlights(&conn, &paper).unwrap(), [expected, other]);

        // "No tag" and an empty note.
        let cleared = HighlightEdit { extraction_tag_id: None, note: String::new(), ..edit };
        update_highlight(&conn, &saved.id, &cleared).unwrap();
        let listed = list_highlights(&conn, &paper).unwrap();
        assert_eq!((listed[0].extraction_tag_id.clone(), listed[0].note.as_str()), (None, ""));
    }

    #[test]
    fn refuses_a_change_to_something_that_does_not_exist() {
        let (_dir, conn, paper) = library_with_paper();
        let saved = add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Green, vec![LINE])).unwrap();
        let good = HighlightEdit {
            category_id: saved.category_id.clone(),
            extraction_tag_id: None,
            note: "n".into(),
        };
        let no_category = HighlightEdit { category_id: "nope".into(), ..good.clone() };
        let no_tag = HighlightEdit { extraction_tag_id: Some("nope".into()), ..good.clone() };
        assert!(update_highlight(&conn, &saved.id, &no_category).is_err());
        assert!(update_highlight(&conn, &saved.id, &no_tag).is_err());
        assert!(update_highlight(&conn, "no-such-highlight", &good).is_err());
        assert_eq!(list_highlights(&conn, &paper).unwrap(), [saved]);
    }

    #[test]
    fn deletes_only_that_highlight_and_leaves_the_decision() {
        let (_dir, conn, paper) = library_with_paper();
        conn.execute("UPDATE paper SET decision = 'exclude' WHERE id = ?1", [&paper]).unwrap();
        let first = add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Red, vec![LINE])).unwrap();
        let second = add_highlight(&conn, &paper, &new(&conn, 2, PaletteColor::Red, vec![LINE])).unwrap();

        delete_highlight(&conn, &first.id).unwrap();
        assert_eq!(list_highlights(&conn, &paper).unwrap(), [second]);
        // Already gone: nothing else is touched.
        delete_highlight(&conn, &first.id).unwrap();
        let (decision, papers, categories): (String, i64, i64) = conn
            .query_row(
                "SELECT decision, (SELECT count(*) FROM paper), (SELECT count(*) FROM highlight_category) FROM paper",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((decision.as_str(), papers, categories), ("exclude", 1, 4));
    }

    #[test]
    fn a_damaged_row_is_left_out_of_the_list() {
        let (_dir, conn, paper) = library_with_paper();
        add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Red, vec![LINE])).unwrap();
        conn.execute(
            "INSERT INTO highlight (paper_id, page, highlight_category_id, text, rects)
             VALUES (?1, 2, ?2, 't', '{\"not\":\"a list\"}')",
            [&paper, &category(&conn, PaletteColor::Red)],
        )
        .unwrap();
        assert_eq!(list_highlights(&conn, &paper).unwrap().len(), 1);
    }

    // ---- Managing categories (FR-08.6, T-62) ----

    fn names(conn: &Connection) -> Vec<String> {
        list_categories(conn).unwrap().into_iter().map(|c| format!("{} {}", c.label, c.color.as_str())).collect()
    }

    #[test]
    fn adds_renames_recolors_and_keeps_categories_across_reopening() {
        let (dir, conn, paper) = library_with_paper();
        let site = add_category(&conn, "  Site ", PaletteColor::Orange).unwrap();
        assert_eq!((site.label.as_str(), site.color, site.sort_order), ("Site", PaletteColor::Orange, 4));
        let blue = category(&conn, PaletteColor::Blue);
        let marked = add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Blue, vec![LINE])).unwrap();

        update_category(&conn, &blue, " Methods ", PaletteColor::Purple).unwrap();
        // Only the letter case of its own name: still the same category.
        update_category(&conn, &site.id, "SITE", PaletteColor::Orange).unwrap();
        drop(conn);
        let conn = crate::db::library::open_library(dir.path()).unwrap().conn;
        assert_eq!(
            names(&conn),
            ["Inclusion green", "Exclusion red", "Methods purple", "Result yellow", "SITE orange"]
        );
        // The highlight follows its category to the new color.
        assert_eq!(list_highlights(&conn, &paper).unwrap(), [marked]);
    }

    #[test]
    fn refuses_empty_repeated_names_used_colors_and_a_ninth_category() {
        let (_dir, conn, _) = library_with_paper();
        let red = category(&conn, PaletteColor::Red);
        let before = names(&conn);

        assert!(add_category(&conn, " ", PaletteColor::Gray).is_err());
        for repeated in ["Exclusion", " exclusion ", "EXCLUSION"] {
            let error = add_category(&conn, repeated, PaletteColor::Gray).unwrap_err();
            assert_eq!(error.code, ErrorCode::DuplicateName, "{repeated}");
        }
        assert_eq!(add_category(&conn, "Other", PaletteColor::Red).unwrap_err().code, ErrorCode::Other);
        assert!(update_category(&conn, &red, "", PaletteColor::Red).is_err());
        assert_eq!(
            update_category(&conn, &red, "method", PaletteColor::Red).unwrap_err().code,
            ErrorCode::DuplicateName
        );
        assert!(update_category(&conn, &red, "Exclusion", PaletteColor::Green).is_err());
        assert!(update_category(&conn, "nope", "New", PaletteColor::Gray).is_err());
        assert_eq!(names(&conn), before);

        for (label, color) in [("A", PaletteColor::Purple), ("B", PaletteColor::Orange), ("C", PaletteColor::Pink)] {
            add_category(&conn, label, color).unwrap();
        }
        add_category(&conn, "D", PaletteColor::Gray).unwrap();
        assert_eq!(list_categories(&conn).unwrap().len(), MAX_CATEGORIES);
        assert!(add_category(&conn, "E", PaletteColor::Gray).is_err());
        assert_eq!(list_categories(&conn).unwrap().len(), MAX_CATEGORIES);
    }

    #[test]
    fn reorders_all_categories_or_none() {
        let (_dir, conn, _) = library_with_paper();
        let ids: Vec<String> = list_categories(&conn).unwrap().into_iter().map(|c| c.id).collect();
        let order = |picked: &[usize]| picked.iter().map(|&at| ids[at].clone()).collect::<Vec<_>>();

        reorder_categories(&conn, &order(&[3, 0, 1, 2])).unwrap();
        let reordered = ["Result yellow", "Inclusion green", "Exclusion red", "Method blue"];
        assert_eq!(names(&conn), reordered);
        for wrong in [order(&[0, 1, 2]), order(&[0, 0, 1, 2]), order(&[0, 1, 2, 3, 3])] {
            assert!(reorder_categories(&conn, &wrong).is_err());
        }
        assert_eq!(names(&conn), reordered);
        // A new category still comes last.
        add_category(&conn, "Site", PaletteColor::Gray).unwrap();
        assert_eq!(names(&conn).last().unwrap(), "Site gray");
    }

    /// Every highlight as (paper, page, text, note, tag, category label).
    fn every_highlight(conn: &Connection) -> Vec<(String, u32, String, String, Option<String>, String)> {
        conn.prepare(
            "SELECT h.paper_id, h.page, h.text, h.note, h.extraction_tag_id, c.label
             FROM highlight h JOIN highlight_category c ON c.id = h.highlight_category_id ORDER BY h.rowid",
        )
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
    }

    #[test]
    fn deleting_a_category_in_use_moves_its_highlights_and_loses_none() {
        // FR-08.6; rule 8 of CLAUDE.md.
        let (_dir, conn, paper) = library_with_paper();
        let other: String = conn.query_row("INSERT INTO paper DEFAULT VALUES RETURNING id", [], |r| r.get(0)).unwrap();
        conn.execute("UPDATE paper SET decision = 'exclude'", []).unwrap();
        let tag = add_tag(&conn, "FCR", 0);
        let red = category(&conn, PaletteColor::Red);
        let yellow = category(&conn, PaletteColor::Yellow);
        for (on, page, color) in [
            (&paper, 1, PaletteColor::Red),
            (&other, 2, PaletteColor::Red),
            (&paper, 3, PaletteColor::Green),
        ] {
            let saved = add_highlight(&conn, on, &new(&conn, page, color, vec![LINE])).unwrap();
            let edit = HighlightEdit {
                category_id: saved.category_id,
                extraction_tag_id: Some(tag.clone()),
                note: format!("note {page}"),
            };
            update_highlight(&conn, &saved.id, &edit).unwrap();
        }
        assert_eq!(category_uses(&conn, &red).unwrap(), 2);
        assert_eq!(category_uses(&conn, &yellow).unwrap(), 0);

        let before = every_highlight(&conn);
        delete_category(&conn, &red, Some(&yellow)).unwrap();

        let moved: Vec<_> = before
            .into_iter()
            .map(|(p, page, text, note, tag, label)| {
                (p, page, text, note, tag, if label == "Exclusion" { "Result".to_string() } else { label })
            })
            .collect();
        assert_eq!(every_highlight(&conn), moved);
        assert_eq!(names(&conn), ["Inclusion green", "Method blue", "Result yellow"]);
        // Rule 1: decisions stay as they were.
        let decisions: i64 =
            conn.query_row("SELECT count(*) FROM paper WHERE decision = 'exclude'", [], |r| r.get(0)).unwrap();
        assert_eq!(decisions, 2);
    }

    #[test]
    fn a_category_in_use_is_kept_without_a_valid_place_for_its_highlights() {
        let (_dir, conn, paper) = library_with_paper();
        let red = category(&conn, PaletteColor::Red);
        add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Red, vec![LINE])).unwrap();
        let before = (names(&conn), every_highlight(&conn));

        for move_to in [None, Some(red.as_str()), Some("no-such-category")] {
            assert!(delete_category(&conn, &red, move_to).is_err(), "{move_to:?}");
        }
        assert_eq!((names(&conn), every_highlight(&conn)), before);
    }

    #[test]
    fn deletes_an_unused_category_but_never_the_last_one() {
        let (_dir, conn, paper) = library_with_paper();
        let ids: Vec<String> = list_categories(&conn).unwrap().into_iter().map(|c| c.id).collect();
        // Unused: no place to move to is needed. Already gone: fine.
        delete_category(&conn, &ids[3], None).unwrap();
        delete_category(&conn, &ids[3], None).unwrap();
        delete_category(&conn, &ids[2], None).unwrap();
        add_highlight(&conn, &paper, &new(&conn, 1, PaletteColor::Green, vec![LINE])).unwrap();
        delete_category(&conn, &ids[0], Some(&ids[1])).unwrap();
        assert_eq!(names(&conn), ["Exclusion red"]);

        assert!(delete_category(&conn, &ids[1], None).is_err());
        assert_eq!(names(&conn), ["Exclusion red"]);
        assert_eq!(every_highlight(&conn).len(), 1);
        // The freed colors can be used again.
        add_category(&conn, "Inclusion", PaletteColor::Green).unwrap();
    }
}
