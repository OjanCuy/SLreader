//! Closing the window without losing what is still being saved (PRD Section 9,
//! "Kehilangan data"; T-55).
//!
//! Notes and other typed text are saved a moment after the user stops typing. So when
//! the window is asked to close, it stays open and the UI is told first
//! (`close-requested`). The UI saves what is waiting and then closes the window itself
//! (`close_window`), or, when something could not be saved, asks the user and answers
//! with `keep_window_open`.
//!
//! A UI that does not answer must never keep the app from closing: a close request
//! more than `UI_ANSWER` after an unanswered one closes the window.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long the UI has to answer before another close request closes the window.
/// The UI gives up saving after 3 seconds (`src/lib/closing.ts`).
pub const UI_ANSWER: Duration = Duration::from_secs(5);

/// What to do with a request to close the window.
#[derive(Debug, PartialEq, Eq)]
pub enum OnClose {
    /// Keep the window open and tell the UI.
    AskUi,
    /// Keep the window open: the UI is still saving.
    Wait,
    /// Let the window close.
    Close,
}

/// When the UI was last told about a close request it has not answered yet.
#[derive(Default)]
pub struct CloseGuard(Mutex<Option<Instant>>);

impl CloseGuard {
    pub fn request(&self, now: Instant) -> OnClose {
        let mut asked = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match *asked {
            None => {
                *asked = Some(now);
                OnClose::AskUi
            }
            Some(at) if now.saturating_duration_since(at) < UI_ANSWER => OnClose::Wait,
            Some(_) => OnClose::Close,
        }
    }

    /// The UI answered and keeps the window open: the next request asks it again.
    pub fn answered(&self) {
        *self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_request_asks_the_ui_and_more_requests_wait_for_it() {
        let guard = CloseGuard::default();
        let start = Instant::now();
        assert_eq!(guard.request(start), OnClose::AskUi);
        assert_eq!(guard.request(start + Duration::from_secs(1)), OnClose::Wait);
        assert_eq!(guard.request(start + UI_ANSWER - Duration::from_millis(1)), OnClose::Wait);
    }

    #[test]
    fn a_ui_that_does_not_answer_never_keeps_the_window_open() {
        let guard = CloseGuard::default();
        let start = Instant::now();
        guard.request(start);
        assert_eq!(guard.request(start + UI_ANSWER), OnClose::Close);
    }

    #[test]
    fn after_the_ui_keeps_the_window_open_the_next_request_asks_again() {
        let guard = CloseGuard::default();
        let start = Instant::now();
        guard.request(start);
        guard.answered();
        // Much later, e.g. while the question is on screen.
        assert_eq!(guard.request(start + UI_ANSWER * 10), OnClose::AskUi);
    }
}
