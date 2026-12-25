//! Calendar and document artifacts generated in Rust; the webview only shares
//! the resulting file.

use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventArgs {
    pub title: String,
    pub start: String,
    pub minutes: Option<u32>,
    pub location: Option<String>,
    pub description: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub name: String,
    pub mime: String,
    pub content: String,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// Civil date from days since the Unix epoch (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (
        if month <= 2 { year + 1 } else { year },
        month as u32,
        day as u32,
    )
}

fn ics_date(epoch_ms: i64) -> String {
    let seconds = epoch_ms.div_euclid(1000);
    let days = seconds.div_euclid(86_400);
    let day_seconds = seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let hour = day_seconds / 3600;
    let minute = (day_seconds % 3600) / 60;
    let second = day_seconds % 60;
    format!("{year:04}{month:02}{day:02}T{hour:02}{minute:02}{second:02}Z")
}

fn ics_escape(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('\n', "\\n")
        .replace(',', "\\,")
        .replace(';', "\\;")
}

#[tauri::command]
pub fn build_calendar_event(args: CalendarEventArgs) -> Result<Artifact, String> {
    let start = crate::chatsync::chrono_like_parse(&args.start)
        .ok_or("start must be an ISO date/time, e.g. 2026-12-24T18:00:00")? as i64;
    let end = start + i64::from(args.minutes.unwrap_or(30).max(5)) * 60_000;
    let stamp = now_ms();
    let lines = [
        "BEGIN:VCALENDAR".to_string(),
        "VERSION:2.0".to_string(),
        "PRODID:-//Struct Mobile//EN".to_string(),
        "BEGIN:VEVENT".to_string(),
        format!("UID:struct-{stamp}@struct.mobile"),
        format!("DTSTAMP:{}", ics_date(stamp as i64)),
        format!("DTSTART:{}", ics_date(start)),
        format!("DTEND:{}", ics_date(end)),
        format!("SUMMARY:{}", ics_escape(&args.title)),
        args.location
            .as_deref()
            .map(|value| format!("LOCATION:{}", ics_escape(value)))
            .unwrap_or_default(),
        args.description
            .as_deref()
            .map(|value| format!("DESCRIPTION:{}", ics_escape(value)))
            .unwrap_or_default(),
        "END:VEVENT".to_string(),
        "END:VCALENDAR".to_string(),
    ];
    Ok(Artifact {
        name: "event.ics".into(),
        mime: "text/calendar".into(),
        content: lines
            .into_iter()
            .filter(|line| !line.is_empty())
            .collect::<Vec<_>>()
            .join("\r\n"),
    })
}

#[tauri::command]
pub fn build_document(title: String, content: String, format: Option<String>) -> Artifact {
    let html = format.as_deref() == Some("html");
    let safe_title: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '-'
            }
        })
        .take(60)
        .collect();
    let file = if safe_title.is_empty() {
        "struct-document".to_string()
    } else {
        safe_title
    };
    Artifact {
        name: format!("{file}.{}", if html { "html" } else { "md" }),
        mime: if html { "text/html" } else { "text/markdown" }.into(),
        content: if html {
            format!(
                "<!doctype html><html><head><meta charset=\"utf-8\"><title>{title}</title></head><body>{content}</body></html>"
            )
        } else {
            content
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_ics_dates() {
        // 2026-12-24T18:00:00Z
        let epoch = crate::chatsync::chrono_like_parse("2026-12-24T18:00:00Z").unwrap() as i64;
        assert_eq!(ics_date(epoch), "20261224T180000Z");
    }

    #[test]
    fn escapes_ics_text() {
        assert_eq!(ics_escape("a,b;c\nd"), "a\\,b\\;c\\nd");
    }

    #[test]
    fn names_documents() {
        let artifact = build_document("My plan!".into(), "# hi".into(), None);
        assert_eq!(artifact.name, "My-plan-.md");
        assert_eq!(artifact.mime, "text/markdown");
    }
}
