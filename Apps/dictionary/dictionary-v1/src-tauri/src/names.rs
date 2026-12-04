//! Text rules: how a title becomes a file or folder name, how an entry's markdown file is laid out,
//! how text is normalised for searching, and the timestamp format.

use std::collections::HashSet;

use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

/// The longest name part of a folder or file name, as the notes strategy says.
pub const MAX_PART: usize = 100;

/// A title made into a name part (the notes strategy's rule): characters not allowed in a file name
/// are dropped, except `/`, which becomes `%` (and `%` itself becomes `%%`); at most 100 characters,
/// and if the 100th is the first `%` of a `%%` that escapes an original `%`, it goes too. Then, so the
/// name is valid everywhere: no trailing dot or space, never empty, never a name Windows reserves.
pub fn name_part_from_title(title: &str) -> String {
    // (character, whether it is the first % of an escaped %)
    let mut chars: Vec<(char, bool)> = Vec::new();
    for c in title.trim().chars() {
        match c {
            '/' => chars.push(('%', false)),
            '%' => {
                chars.push(('%', true));
                chars.push(('%', false));
            }
            '<' | '>' | ':' | '"' | '\\' | '|' | '?' | '*' => {}
            c if c.is_control() => {}
            c => chars.push((c, false)),
        }
    }
    if chars.len() > MAX_PART {
        chars.truncate(MAX_PART);
        if chars[MAX_PART - 1].1 {
            chars.pop();
        }
    }
    let mut part: String = chars.into_iter().map(|(c, _)| c).collect();
    while part.ends_with('.') || part.ends_with(' ') {
        part.pop();
    }
    if part.is_empty() {
        part.push('_');
    }
    if is_windows_reserved(&part) {
        part.push('_');
    }
    part
}

fn is_windows_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit()
            && stem.as_bytes()[3] != b'0')
}

pub const ENTRY_EXTENSION: &str = ".md";

/// A file name for a new entry `word` that none of `taken` (lowercased names, since Filen, Windows and
/// Android's shared storage all compare names case-insensitively) already has: `<name part>.md`, or
/// `<name part> ~2.md`, `~3`… when that is taken.
pub fn entry_file_name(word: &str, taken: &HashSet<String>) -> String {
    let part = name_part_from_title(word);
    let plain = format!("{part}{ENTRY_EXTENSION}");
    if !taken.contains(&plain.to_lowercase()) {
        return plain;
    }
    (2..)
        .map(|n| {
            let suffix = format!(" ~{n}");
            let room = MAX_PART - suffix.chars().count();
            let mut base: String = part.chars().take(room).collect();
            while base.ends_with('.') || base.ends_with(' ') {
                base.pop();
            }
            format!("{base}{suffix}{ENTRY_EXTENSION}")
        })
        .find(|name| !taken.contains(&name.to_lowercase()))
        .unwrap()
}

/// The characters escaped in an entry's heading, so the word shows exactly as typed.
const ESCAPED: &[char] = &['\\', '`', '*', '_', '[', ']', '<', '>', '&', '|', '~', '#'];

/// An entry's markdown file: the word as the primary heading, then the description.
pub fn compose_entry(word: &str, description: &str) -> String {
    let mut heading = String::with_capacity(word.len() + 8);
    for c in word.trim().chars() {
        if ESCAPED.contains(&c) {
            heading.push('\\');
        }
        heading.push(c);
    }
    let description = description.trim_matches(|c| c == '\n' || c == '\r').trim_end();
    if description.is_empty() {
        format!("# {heading}\n")
    } else {
        format!("# {heading}\n\n{description}\n")
    }
}

/// The word and description of an entry's markdown file. A file that doesn't start with a primary
/// heading (written by hand, say) is all description, and its word is `fallback_word`.
pub fn parse_entry(content: &str, fallback_word: &str) -> (String, String) {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let trimmed = content.trim_start_matches(['\n', '\r']);
    let (first, rest) = trimmed.split_once('\n').unwrap_or((trimmed, ""));
    let first = first.trim_end_matches('\r');
    match first.strip_prefix("# ") {
        Some(heading) => {
            let word = unescape_heading(heading.trim());
            let description = rest.trim_start_matches(['\n', '\r']).trim_end().to_string();
            (word, description)
        }
        None => (fallback_word.to_string(), content.trim().to_string()),
    }
}

fn unescape_heading(heading: &str) -> String {
    let mut out = String::with_capacity(heading.len());
    let mut chars = heading.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(&next) = chars.peek() {
                if next.is_ascii_punctuation() {
                    out.push(next);
                    chars.next();
                    continue;
                }
            }
        }
        out.push(c);
    }
    out
}

/// An entry file's name without the extension: the word to show when the file has no heading.
pub fn fallback_word(file: &str) -> String {
    file.strip_suffix(ENTRY_EXTENSION).unwrap_or(file).to_string()
}

/// Text as it is compared when searching: lowercase, without diacritics (`Café` → `cafe`).
/// The frontend does the same (`src/text.ts`).
pub fn normalize(text: &str) -> String {
    text.nfd().filter(|c| !is_combining_mark(*c)).flat_map(char::to_lowercase).collect()
}

/// UTC now, with seven fractional digits, as the notes strategy's JSON files have it:
/// `2026-09-19T07:34:04.0283216Z`.
pub fn timestamp_now() -> String {
    let now = chrono::Utc::now();
    format!("{}.{:07}Z", now.format("%Y-%m-%dT%H:%M:%S"), now.timestamp_subsec_nanos() / 100)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_become_valid_name_parts() {
        assert_eq!(name_part_from_title("hello"), "hello");
        assert_eq!(name_part_from_title("a/b"), "a%b");
        assert_eq!(name_part_from_title("50% off"), "50%% off");
        assert_eq!(name_part_from_title("what? <really>: \"yes\" | no*"), "what really yes  no");
        assert_eq!(name_part_from_title("etc."), "etc");
        assert_eq!(name_part_from_title("???"), "_");
        assert_eq!(name_part_from_title("con"), "con_");
        assert_eq!(name_part_from_title("COM1.txt"), "COM1.txt_");
        assert_eq!(name_part_from_title("COM0"), "COM0");
        assert_eq!(name_part_from_title("Straße"), "Straße");
    }

    #[test]
    fn long_titles_are_cut_without_leaving_half_an_escape() {
        let long = "x".repeat(150);
        assert_eq!(name_part_from_title(&long).chars().count(), 100);
        // 99 x's then a %: the escape's first % would be the 100th character, so it goes.
        let title = format!("{}%tail", "x".repeat(99));
        assert_eq!(name_part_from_title(&title), "x".repeat(99));
        let title = format!("{}%tail", "x".repeat(98));
        assert_eq!(name_part_from_title(&title), format!("{}%%", "x".repeat(98)));
    }

    #[test]
    fn entry_file_names_avoid_case_insensitive_clashes() {
        let mut taken = HashSet::new();
        assert_eq!(entry_file_name("Polish", &taken), "Polish.md");
        taken.insert("polish.md".to_string());
        assert_eq!(entry_file_name("polish", &taken), "polish ~2.md");
        taken.insert("polish ~2.md".to_string());
        assert_eq!(entry_file_name("POLISH", &taken), "POLISH ~3.md");
        let long = "y".repeat(120);
        taken.insert(format!("{}.md", "y".repeat(100)));
        let name = entry_file_name(&long, &taken);
        assert_eq!(name, format!("{} ~2.md", "y".repeat(97)));
    }

    #[test]
    fn entries_round_trip_through_their_markdown() {
        for word in ["hello", "a *star* & [link] <tag> | ~x~ #1 \\ back", "ça va?", "under_score"] {
            let text = compose_entry(word, "Some **bold** text.\n\n- one\n- two\n");
            assert!(text.starts_with("# "));
            assert_eq!(parse_entry(&text, "x"), (word.to_string(), "Some **bold** text.\n\n- one\n- two".to_string()));
        }
        assert_eq!(compose_entry("w", "  \n"), "# w\n");
        assert_eq!(parse_entry("# w\n", "x"), ("w".to_string(), String::new()));
        assert_eq!(parse_entry("# w\r\n\r\nline\r\n", "x"), ("w".to_string(), "line".to_string()));
        assert_eq!(parse_entry("no heading here", "fallback"), ("fallback".to_string(), "no heading here".to_string()));
        assert_eq!(parse_entry("## a subheading\ntext", "f").0, "f");
    }

    #[test]
    fn search_text_ignores_case_and_diacritics() {
        assert_eq!(normalize("Café ÉLÈVE Ångström"), "cafe eleve angstrom");
        assert_eq!(normalize("Ştiinţă"), "stiinta");
    }

    #[test]
    fn timestamps_have_seven_fractional_digits() {
        let ts = timestamp_now();
        assert_eq!(ts.len(), "2026-09-19T07:34:04.0283216Z".len(), "{ts}");
        assert!(ts.ends_with('Z'));
    }
}
