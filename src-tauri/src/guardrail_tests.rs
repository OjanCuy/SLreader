//! Guardrail "Kehilangan data" (PRD Section 9, T-55): no highlight, decision, or note
//! is lost after closing and opening a library again, switching libraries, restoring a
//! backup, or updating the app (a schema migration). Target: 0.
//!
//! Each scenario starts from the same filled library, changed only through the
//! functions the commands call, and compares everything the user made before and after.

use std::path::Path;

use rusqlite::{params, Connection};

use crate::backup;
use crate::db::app::open_app_db;
use crate::db::library::{LIBRARY_DB_FILE, LIBRARY_SCHEMA};
use crate::db::{LibraryProblem, Schema};
use crate::decisions::{self, Decision};
use crate::highlights::{self, HighlightEdit, NewHighlight, Rect};
use crate::libraries::{self, ActiveLibrary};
use crate::metadata::{self, Metadata};

struct Setup {
    root: tempfile::TempDir,
    app: Connection,
    active: Option<ActiveLibrary>,
}

fn setup() -> Setup {
    let root = tempfile::tempdir().unwrap();
    let app = open_app_db(&root.path().join("appdata")).unwrap();
    Setup { root, app, active: None }
}

impl Setup {
    fn folder(&self, name: &str) -> String {
        let path = self.root.path().join(name);
        std::fs::create_dir_all(&path).unwrap();
        path.to_str().unwrap().to_string()
    }

    /// Creates and opens a library; returns its registry id and session.
    fn create(&mut self, name: &str) -> (i64, u64) {
        let folder = self.folder(name);
        let summary = libraries::create(&self.app, &mut self.active, &folder, name).unwrap();
        (summary.id, summary.session.unwrap())
    }

    fn open(&mut self, id: i64) -> u64 {
        libraries::open(&self.app, &mut self.active, id).unwrap().session.unwrap()
    }

    fn conn(&self, session: u64) -> &Connection {
        libraries::library_for_writing(&self.active, session).unwrap()
    }

    fn folder_of_active(&self) -> &Path {
        &self.active.as_ref().unwrap().folder
    }
}

/// Fills a library the way a user would: papers with metadata, a decision, a reason,
/// a note, and highlights with categories, tags, and notes. Returns nothing: the
/// snapshot is what counts.
fn fill(conn: &Connection, prefix: &str) {
    conn.execute("UPDATE library SET research_questions = 'RQ1: does feed matter?\nRQ2'", []).unwrap();
    conn.execute(
        "INSERT INTO exclusion_reason (code, label, sort_order) VALUES ('E3', 'Wrong population', 0)",
        [],
    )
    .unwrap();
    conn.execute("INSERT INTO inclusion_criterion (code, label, sort_order) VALUES ('I1', 'Fish', 0)", []).unwrap();
    conn.execute("INSERT INTO extraction_tag (label, sort_order) VALUES ('FCR', 0)", []).unwrap();
    let reason: String = conn.query_row("SELECT id FROM exclusion_reason", [], |r| r.get(0)).unwrap();
    let tag: String = conn.query_row("SELECT id FROM extraction_tag", [], |r| r.get(0)).unwrap();
    let categories = highlights::list_categories(conn).unwrap();

    for (index, decision) in [Decision::Include, Decision::Exclude, Decision::Undecided].into_iter().enumerate() {
        let paper: String = conn
            .query_row(
                "INSERT INTO paper (file_path) VALUES (?1) RETURNING id",
                [format!("pdfs/{prefix}-{index}.pdf")],
                |r| r.get(0),
            )
            .unwrap();
        metadata::set_metadata(
            conn,
            &paper,
            &Metadata {
                ref_no: Some(index as i64 + 1),
                title: format!("{prefix} paper {index} – é 🐟"),
                year: Some(2020 + index as i64),
                source_database: "Scopus".into(),
                doi: format!("10.1000/{prefix}.{index}"),
            },
        )
        .unwrap();
        decisions::set_decision(conn, &paper, decision).unwrap();
        decisions::set_exclusion_reason(conn, &paper, Some(&reason)).unwrap();
        decisions::set_assessment_note(conn, &paper, &format!("Note {index}\nsee [#1]")).unwrap();
        for (page, category) in categories.iter().enumerate().take(2) {
            let added = highlights::add_highlight(
                conn,
                &paper,
                &NewHighlight {
                    page: page as u32 + 1,
                    category_id: category.id.clone(),
                    text: format!("{prefix} text {index}.{page}"),
                    rects: vec![Rect { x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
                },
            )
            .unwrap();
            highlights::update_highlight(
                conn,
                &added.id,
                &HighlightEdit {
                    category_id: category.id.clone(),
                    extraction_tag_id: (page == 0).then(|| tag.clone()),
                    note: format!("highlight note {index}.{page}"),
                },
            )
            .unwrap();
        }
    }
}

/// Everything the user made, as text, in a fixed order. Lists are matched by their
/// labels, not their ids, so a library made from a backup compares too.
fn snapshot(conn: &Connection) -> Vec<String> {
    let rows = |sql: &str| -> Vec<String> {
        let mut stmt = conn.prepare(sql).unwrap();
        let width = stmt.column_count();
        stmt.query_map([], |r| {
            (0..width)
                .map(|i| r.get::<_, rusqlite::types::Value>(i).map(|v| format!("{v:?}")))
                .collect::<rusqlite::Result<Vec<_>>>()
                .map(|cells| cells.join(" | "))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
    };
    [
        rows("SELECT name, research_questions FROM library"),
        rows("SELECT code, label, sort_order FROM inclusion_criterion ORDER BY code"),
        rows("SELECT code, label, sort_order FROM exclusion_reason ORDER BY code"),
        rows("SELECT label, sort_order FROM extraction_tag ORDER BY label"),
        rows("SELECT label, color, sort_order FROM highlight_category ORDER BY sort_order"),
        rows(
            "SELECT p.id, p.file_path, p.ref_no, p.title, p.year, p.source_database, p.doi, p.decision,
                    r.code, p.assessment_note
             FROM paper p LEFT JOIN exclusion_reason r ON r.id = p.exclusion_reason_id
             ORDER BY p.id",
        ),
        rows(
            "SELECT h.id, h.paper_id, h.page, h.text, h.rects, h.note, c.label, c.color, t.label, h.created_at
             FROM highlight h
             JOIN highlight_category c ON c.id = h.highlight_category_id
             LEFT JOIN extraction_tag t ON t.id = h.extraction_tag_id
             ORDER BY h.id",
        ),
    ]
    .concat()
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap()
}

#[test]
fn closing_and_opening_again_keeps_everything() {
    let mut s = setup();
    let (id, session) = s.create("Review");
    fill(s.conn(session), "a");
    let before = snapshot(s.conn(session));
    assert_eq!(count(s.conn(session), "highlight"), 6);

    // Closing the app drops the connection; opening the app opens the file again.
    s.active = None;
    drop(s.app);
    s.app = open_app_db(&s.root.path().join("appdata")).unwrap();
    let session = s.open(id);
    assert_eq!(snapshot(s.conn(session)), before);
}

#[test]
fn switching_libraries_keeps_both_and_mixes_nothing() {
    let mut s = setup();
    let (a, session_a) = s.create("A");
    fill(s.conn(session_a), "a");
    let before_a = snapshot(s.conn(session_a));

    let (b, session_b) = s.create("B");
    fill(s.conn(session_b), "b");
    let before_b = snapshot(s.conn(session_b));

    // A screen left over from A can no longer read or write anything (FR-14.4).
    assert!(libraries::library_for_writing(&s.active, session_a).is_err());
    assert!(libraries::library_for_reading(&s.active, session_a).is_err());

    for _ in 0..3 {
        let session = s.open(a);
        assert_eq!(snapshot(s.conn(session)), before_a);
        let session = s.open(b);
        assert_eq!(snapshot(s.conn(session)), before_b);
    }
}

#[test]
fn restoring_a_backup_loses_nothing() {
    let mut s = setup();
    let (_, session) = s.create("Review");
    fill(s.conn(session), "a");
    let backup = backup::parse(backup::export(s.conn(session)).unwrap().as_bytes()).unwrap();
    let at_backup = snapshot(s.conn(session));

    // Work done after the backup: one more paper with a highlight and a decision.
    let conn = s.conn(session);
    let later: String = conn.query_row("INSERT INTO paper DEFAULT VALUES RETURNING id", [], |r| r.get(0)).unwrap();
    decisions::set_decision(conn, &later, Decision::Include).unwrap();
    decisions::set_assessment_note(conn, &later, "added after the backup").unwrap();
    let category = highlights::list_categories(conn).unwrap()[0].id.clone();
    highlights::add_highlight(
        conn,
        &later,
        &NewHighlight { page: 1, category_id: category, text: "later".into(), rects: vec![Rect { x: 0.1, y: 0.1, w: 0.2, h: 0.02 }] },
    )
    .unwrap();
    let before = snapshot(conn);

    // Restoring into the same library: the papers in the backup are the same, and
    // what came after it is kept (restoring never deletes).
    let folder = s.folder_of_active().to_path_buf();
    backup::restore(s.conn(session), &folder, &backup, false).unwrap();
    assert_eq!(snapshot(s.conn(session)), before);

    // Restoring twice changes nothing more.
    backup::restore(s.conn(session), &folder, &backup, false).unwrap();
    assert_eq!(snapshot(s.conn(session)), before);

    // "Restore from backup" on the Libraries screen: a new library equal to the backup.
    let folder = s.folder("Restored");
    let summary = libraries::create_from_backup(&s.app, &mut s.active, &folder, "Review", &backup).unwrap();
    assert_eq!(snapshot(s.conn(summary.session.unwrap())), at_backup);
}

/// The library schema of the first release (version 1): highlights had 4 fixed colors.
const V1_ONLY: Schema = Schema {
    application_id: LIBRARY_SCHEMA.application_id,
    migrations: &[include_str!("db/migrations/library/001_initial.sql")],
};

#[test]
fn updating_the_app_migrates_an_old_library_without_losing_anything() {
    let mut s = setup();
    let folder = s.folder("Old");
    {
        let conn = crate::db::open(&Path::new(&folder).join(LIBRARY_DB_FILE), &V1_ONLY, true).unwrap();
        conn.execute("INSERT INTO library (name) VALUES ('Old review')", []).unwrap();
        conn.execute("INSERT INTO exclusion_reason (id, code, label, sort_order) VALUES ('e', 'E3', 'x', 0)", [])
            .unwrap();
        conn.execute("INSERT INTO extraction_tag (id, label, sort_order) VALUES ('t', 'FCR', 0)", []).unwrap();
        conn.execute(
            "INSERT INTO paper (id, ref_no, title, decision, exclusion_reason_id, assessment_note)
             VALUES ('p1', 1, 'Kept', 'exclude', 'e', 'Old note'), ('p2', 2, 'Also kept', 'include', NULL, '')",
            [],
        )
        .unwrap();
        for (id, color, note) in [("h1", "green", "n1"), ("h2", "red", ""), ("h3", "blue", "n3"), ("h4", "yellow", "")] {
            conn.execute(
                "INSERT INTO highlight (id, paper_id, extraction_tag_id, page, color, text, rects, note)
                 VALUES (?1, 'p1', 't', 2, ?2, ?3, '[]', ?4)",
                params![id, color, format!("text of {id}"), note],
            )
            .unwrap();
        }
    }

    // The new app opens the old library: it is migrated, after a copy was saved.
    let summary = libraries::open_folder(&s.app, &mut s.active, &folder).unwrap();
    let conn = s.conn(summary.session.unwrap());
    assert_eq!(conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 2);
    assert!(Path::new(&folder).join("library-v1-backup.sqlite").exists());
    let papers: Vec<String> = conn
        .prepare("SELECT id || ' ' || decision || ' ' || ifnull(exclusion_reason_id, '-') || ' ' || assessment_note FROM paper ORDER BY id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(papers, ["p1 exclude e Old note", "p2 include - "]);
    let highlights: Vec<String> = conn
        .prepare(
            "SELECT h.id || ' ' || c.color || ' ' || h.text || ' ' || h.note || ' ' || ifnull(h.extraction_tag_id, '-')
             FROM highlight h JOIN highlight_category c ON c.id = h.highlight_category_id ORDER BY h.id",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        highlights,
        [
            "h1 green text of h1 n1 t",
            "h2 red text of h2  t",
            "h3 blue text of h3 n3 t",
            "h4 yellow text of h4  t",
        ]
    );
}

#[test]
fn an_older_app_opens_a_newer_library_read_only_and_never_changes_it() {
    let mut s = setup();
    let (id, session) = s.create("Review");
    fill(s.conn(session), "a");
    let before = snapshot(s.conn(session));
    let file = s.folder_of_active().join(LIBRARY_DB_FILE);
    s.conn(session).pragma_update(None, "user_version", 99).unwrap();
    s.active = None;
    let bytes = std::fs::read(&file).unwrap();

    let summary = libraries::open(&s.app, &mut s.active, id).unwrap();
    let session = summary.session.unwrap();
    assert_eq!(s.active.as_ref().unwrap().library.read_only, Some(LibraryProblem::NewerVersion));
    assert!(libraries::library_for_writing(&s.active, session).is_err());
    assert_eq!(snapshot(libraries::library_for_reading(&s.active, session).unwrap()), before);
    s.active = None;
    assert_eq!(std::fs::read(&file).unwrap(), bytes);
}
