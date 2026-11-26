//! CSV/TSV text layer: header directives, delimiter detection, record parsing and writing
//! (ANALYSIS §20.2). Behaviour checked against Anki 26.09.4 (`rslib/src/import_export/text/csv`).

use super::super::{CsvDelimiter, CsvDupeResolution};

impl CsvDelimiter {
    pub(crate) fn as_char(self) -> char {
        match self {
            CsvDelimiter::Tab => '\t',
            CsvDelimiter::Comma => ',',
            CsvDelimiter::Semicolon => ';',
            CsvDelimiter::Pipe => '|',
            CsvDelimiter::Colon => ':',
            CsvDelimiter::Space => ' ',
        }
    }

    /// `#separator:` value: a name (any case) or the literal character.
    fn from_header_value(value: &str) -> Option<Self> {
        let delimiter = match value.to_ascii_lowercase().as_str() {
            "tab" | "\t" => CsvDelimiter::Tab,
            "comma" | "," => CsvDelimiter::Comma,
            "semicolon" | ";" => CsvDelimiter::Semicolon,
            "pipe" | "|" => CsvDelimiter::Pipe,
            "colon" | ":" => CsvDelimiter::Colon,
            "space" | " " => CsvDelimiter::Space,
            _ => return None,
        };
        Some(delimiter)
    }
}

/// Anki's `delimiter_from_line`: the first of tab, pipe, semicolon, colon, comma present in
/// the line, else space.
pub(crate) fn detect_delimiter(line: &str) -> CsvDelimiter {
    [
        CsvDelimiter::Tab,
        CsvDelimiter::Pipe,
        CsvDelimiter::Semicolon,
        CsvDelimiter::Colon,
        CsvDelimiter::Comma,
    ]
    .into_iter()
    .find(|d| line.contains(d.as_char()))
    .unwrap_or(CsvDelimiter::Space)
}

/// `#match scope:` (Anki `MatchScope`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum MatchScope {
    #[default]
    Notetype,
    NotetypeAndDeck,
}

/// Header directives as raw values; resolution against the collection happens later.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Header {
    pub separator: Option<CsvDelimiter>,
    pub html: Option<bool>,
    pub tags: Vec<String>,
    /// Raw `#columns:` value, split once the delimiter is known.
    pub columns: Option<String>,
    pub notetype: Option<String>,
    pub deck: Option<String>,
    pub notetype_column: Option<u32>,
    pub deck_column: Option<u32>,
    pub tags_column: Option<u32>,
    pub guid_column: Option<u32>,
    pub match_scope: MatchScope,
    pub dupe_resolution: Option<CsvDupeResolution>,
}

impl Header {
    /// Column labels from `#columns:` split on the delimiter.
    pub(crate) fn column_labels(&self, delimiter: CsvDelimiter) -> Vec<String> {
        self.columns
            .as_deref()
            .and_then(|raw| parse_records(raw, delimiter).into_iter().next())
            .unwrap_or_default()
    }
}

/// Splits leading `#key:value` lines off `text` (BOM stripped). Returns the header and the
/// rest. Unknown `#` lines are comments; the header ends at the first non-`#` line.
pub(crate) fn split_header(text: &str) -> (Header, &str) {
    let mut text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut header = Header::default();
    while let Some(after_hash) = text.strip_prefix('#') {
        let (line, rest) = match after_hash.find('\n') {
            Some(end) => (&after_hash[..end], &after_hash[end + 1..]),
            None => (after_hash, ""),
        };
        apply_directive(&mut header, line.trim_end_matches('\r'));
        text = rest;
    }
    (header, text)
}

fn apply_directive(header: &mut Header, line: &str) {
    let Some((key, value)) = line.split_once(':') else {
        return;
    };
    let column = || value.trim().parse::<u32>().ok().filter(|&c| c > 0);
    match key.trim().to_ascii_lowercase().as_str() {
        "separator" => header.separator = CsvDelimiter::from_header_value(value),
        "html" => header.html = value.trim().parse::<bool>().ok(),
        "tags" => header.tags = value.split_whitespace().map(str::to_owned).collect(),
        "columns" => header.columns = Some(value.to_owned()),
        "notetype" => header.notetype = Some(value.trim().to_owned()),
        "deck" => header.deck = Some(value.trim().to_owned()),
        "notetype column" => header.notetype_column = column(),
        "deck column" => header.deck_column = column(),
        "tags column" => header.tags_column = column(),
        "guid column" => header.guid_column = column(),
        "match scope" => {
            header.match_scope = match value.trim().to_ascii_lowercase().as_str() {
                "notetype + deck" => MatchScope::NotetypeAndDeck,
                _ => MatchScope::Notetype,
            }
        }
        "if matches" => {
            header.dupe_resolution = match value.trim().to_ascii_lowercase().as_str() {
                "update current" => Some(CsvDupeResolution::Update),
                "keep current" => Some(CsvDupeResolution::Preserve),
                "keep both" => Some(CsvDupeResolution::Duplicate),
                _ => None,
            }
        }
        _ => {}
    }
}

/// Parses records like Anki's csv reader (`flexible`, `"` quoting with `""` escapes, `#`
/// comment lines, empty lines skipped, `\n` or `\r\n` terminators). A quote only opens a
/// quoted field at the start of the field; elsewhere it is literal.
pub(crate) fn parse_records(text: &str, delimiter: CsvDelimiter) -> Vec<Vec<String>> {
    let delim = delimiter.as_char();
    let mut records = Vec::new();
    let mut chars = text.chars().peekable();
    loop {
        match chars.peek() {
            None => break,
            Some('\n' | '\r') => {
                chars.next();
                continue;
            }
            Some('#') => {
                for c in chars.by_ref() {
                    if c == '\n' {
                        break;
                    }
                }
                continue;
            }
            Some(_) => {}
        }
        let mut record = Vec::new();
        let mut field = String::new();
        let mut at_field_start = true;
        let mut in_quotes = false;
        loop {
            let Some(c) = chars.next() else {
                record.push(std::mem::take(&mut field));
                break;
            };
            if in_quotes {
                if c != '"' {
                    field.push(c);
                } else if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else if c == '"' && at_field_start {
                in_quotes = true;
                at_field_start = false;
            } else if c == delim {
                record.push(std::mem::take(&mut field));
                at_field_start = true;
            } else if c == '\n' || c == '\r' {
                if c == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                record.push(std::mem::take(&mut field));
                break;
            } else {
                field.push(c);
                at_field_start = false;
            }
        }
        records.push(record);
    }
    records
}

/// Writes one record with the quoting Anki's export produces (csv `QuoteStyle::Necessary`):
/// a field containing the delimiter, `"`, `\r`, `\n` or `#` is quoted with `""` escapes. A
/// record made of a single empty field is written as `""`.
pub(crate) fn write_record(out: &mut String, fields: &[String], delimiter: CsvDelimiter) {
    let delim = delimiter.as_char();
    if let [only] = fields
        && only.is_empty()
    {
        out.push_str("\"\"\n");
        return;
    }
    for (i, field) in fields.iter().enumerate() {
        if i > 0 {
            out.push(delim);
        }
        if field.contains([delim, '"', '\r', '\n', '#']) {
            out.push('"');
            out.push_str(&field.replace('"', "\"\""));
            out.push('"');
        } else {
            out.push_str(field);
        }
    }
    out.push('\n');
}
