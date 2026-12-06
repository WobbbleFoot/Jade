//! Stock note types (P02.06, ANALYSIS §11.4).
//!
//! Field and template structure follow Anki's `notetype/stock.rs` (RULE). The CSS is Jade's
//! (DESIGN_SYSTEM §2.2). It runs inside the sandboxed card frame and keeps selectors to a single
//! class, id or element, so user `cardCss` (P14.03) injected after it wins without `!important`.

use super::{
    CardTemplate, CardTemplateConfig, NoteField, NoteFieldConfig, Notetype, NotetypeConfig,
    NotetypeKind, StockNotetypeKind,
};

/// Every stock kind, in the order a new collection receives them.
pub(crate) const ALL_STOCK_KINDS: [StockNotetypeKind; 6] = [
    StockNotetypeKind::Basic,
    StockNotetypeKind::BasicAndReversed,
    StockNotetypeKind::BasicOptionalReversed,
    StockNotetypeKind::BasicTyping,
    StockNotetypeKind::Cloze,
    StockNotetypeKind::ImageOcclusion,
];

/// Anki's default LaTeX header and footer.
const LATEX_PRE: &str = "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n";
const LATEX_POST: &str = "\\end{document}";

/// Default card CSS shared by every stock note type. The five colours come from `--jade-card-*`,
/// which the card frame sets from the app theme (STUDY-CARD-THEME); the fallbacks are the old
/// literals (`stock_css_v1.css`), so the card looks unchanged where they are unset (Anki,
/// exports). A change here needs the old bytes frozen and matched in `stock_css.rs`.
pub(crate) const STOCK_CSS: &str = r#".card {
  --card-fg: var(--jade-card-fg, #1d1d1f);
  --card-bg: var(--jade-card-bg, #ffffff);
  --card-muted: var(--jade-card-muted, #6e6e73);
  --card-hairline: var(--jade-card-hairline, rgba(0, 0, 0, 0.12));
  --card-accent: var(--jade-card-accent, #007aff);
  font-family: -apple-system, BlinkMacSystemFont, "Inter Variable", "Inter", "Segoe UI Variable", system-ui, sans-serif;
  font-size: 22px;
  line-height: 1.5;
  text-align: center;
  color: var(--card-fg);
  background-color: var(--card-bg);
  max-width: 42em;
  margin: 0 auto;
  padding: 24px 20px;
  overflow-wrap: break-word;
  -webkit-font-smoothing: antialiased;
}

.nightMode, .night_mode {
  --card-fg: var(--jade-card-fg, #f5f5f7);
  --card-bg: var(--jade-card-bg, #1c1c1e);
  --card-muted: var(--jade-card-muted, #98989d);
  --card-hairline: var(--jade-card-hairline, rgba(255, 255, 255, 0.16));
  --card-accent: var(--jade-card-accent, #0a84ff);
}

.cloze {
  font-weight: 600;
  color: var(--card-accent);
}

hr#answer {
  border: 0;
  height: 1px;
  margin: 24px auto;
  background-color: var(--card-hairline);
}

img {
  max-width: 100%;
  height: auto;
}

code, pre, kbd, #typeans {
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
  font-size: 0.9em;
}

.extra {
  margin-top: 16px;
  color: var(--card-muted);
}

@media (prefers-contrast: more) {
  .card {
    --card-muted: var(--card-fg);
    --card-hairline: currentColor;
  }
}
"#;

/// Image Occlusion additions: the frame's occlusion runtime lays its canvas over the image.
pub(crate) const IO_CSS: &str = r#"
#image-occlusion-container {
  position: relative;
  display: inline-block;
  max-width: 100%;
}

#image-occlusion-container img {
  display: block;
}

#image-occlusion-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
"#;

const BASIC_ANSWER_FRONT: &str = "{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}";
const BASIC_ANSWER_BACK: &str = "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}";

const IO_QUESTION: &str = r#"{{#Header}}<div>{{Header}}</div>{{/Header}}
<div style="display: none">{{cloze:Occlusion}}</div>
<div id="err"></div>
<div id="image-occlusion-container">
    {{Image}}
    <canvas id="image-occlusion-canvas"></canvas>
</div>
<script>
try {
    anki.imageOcclusion.setup();
} catch (exc) {
    document.getElementById("err").innerHTML = `Error loading image occlusion.<br><br>${exc}`;
}
</script>
"#;

const IO_ANSWER_EXTRA: &str = r#"
<div><button id="toggle">Toggle Masks</button></div>
{{#Back Extra}}<div class="extra">{{Back Extra}}</div>{{/Back Extra}}
"#;

/// Anki's stock types get their fields and templates through `add_field` / `add_template`
/// (rslib/src/notetype/stock.rs:109-184), i.e. `NoteField::new` / `CardTemplate::new`, which give
/// each a random id (fields.rs:41, templates.rs:96).
fn field(name: &str) -> NoteField {
    NoteField {
        ord: None,
        name: name.into(),
        config: NoteFieldConfig {
            font_name: "Arial".into(),
            font_size: 20,
            id: super::config_id::random(),
            ..NoteFieldConfig::default()
        },
    }
}

fn template(name: &str, q: &str, a: &str) -> CardTemplate {
    CardTemplate {
        name: name.into(),
        config: CardTemplateConfig {
            q_format: q.into(),
            a_format: a.into(),
            id: super::config_id::random(),
            ..CardTemplateConfig::default()
        },
        ..CardTemplate::default()
    }
}

fn base(name: &str, kind: StockNotetypeKind, css: String) -> Notetype {
    Notetype {
        name: name.into(),
        config: NotetypeConfig {
            kind: NotetypeKind::Normal,
            css,
            latex_pre: LATEX_PRE.into(),
            latex_post: LATEX_POST.into(),
            original_stock_kind: Some(kind),
            ..NotetypeConfig::default()
        },
        ..Notetype::default()
    }
}

/// A fresh, unsaved stock note type (id 0).
pub(crate) fn stock_notetype(kind: StockNotetypeKind) -> Notetype {
    use StockNotetypeKind as K;
    let css = || STOCK_CSS.to_owned();
    match kind {
        K::Basic => {
            let mut nt = base("Basic", kind, css());
            nt.fields = vec![field("Front"), field("Back")];
            nt.templates = vec![template("Card 1", "{{Front}}", BASIC_ANSWER_BACK)];
            nt
        }
        K::BasicAndReversed => {
            let mut nt = base("Basic (and reversed card)", kind, css());
            nt.fields = vec![field("Front"), field("Back")];
            nt.templates = vec![
                template("Card 1", "{{Front}}", BASIC_ANSWER_BACK),
                template("Card 2", "{{Back}}", BASIC_ANSWER_FRONT),
            ];
            nt
        }
        K::BasicOptionalReversed => {
            let mut nt = base("Basic (optional reversed card)", kind, css());
            nt.fields = vec![field("Front"), field("Back"), field("Add Reverse")];
            nt.templates = vec![
                template("Card 1", "{{Front}}", BASIC_ANSWER_BACK),
                template(
                    "Card 2",
                    "{{#Add Reverse}}{{Back}}{{/Add Reverse}}",
                    BASIC_ANSWER_FRONT,
                ),
            ];
            nt
        }
        K::BasicTyping => {
            let mut nt = base("Basic (type in the answer)", kind, css());
            nt.fields = vec![field("Front"), field("Back")];
            // Anki repeats `{{Front}}` instead of `{{FrontSide}}` so the answer side shows the
            // comparison rather than a second input box.
            nt.templates = vec![template(
                "Card 1",
                "{{Front}}\n\n{{type:Back}}",
                "{{Front}}\n\n<hr id=answer>\n\n{{type:Back}}",
            )];
            nt
        }
        K::Cloze => {
            let mut nt = base("Cloze", kind, css());
            nt.config.kind = NotetypeKind::Cloze;
            nt.fields = vec![field("Text"), field("Back Extra")];
            nt.templates = vec![template(
                "Cloze",
                "{{cloze:Text}}",
                "{{cloze:Text}}<br>\n{{Back Extra}}",
            )];
            nt
        }
        K::ImageOcclusion => {
            let mut nt = base("Image Occlusion", kind, format!("{STOCK_CSS}{IO_CSS}"));
            nt.config.kind = NotetypeKind::Cloze;
            // Anki's field names; `tag` is the field's role for the occlusion editor.
            let names = ["Occlusion", "Image", "Header", "Back Extra", "Comments"];
            nt.fields = names
                .iter()
                .zip(0u32..)
                .map(|(name, tag)| {
                    let mut f = field(name);
                    f.config.tag = Some(tag);
                    // The occlusion runtime needs the first four; Comments is free-form.
                    f.config.prevent_deletion = tag < 4;
                    f
                })
                .collect();
            let answer = format!("{IO_QUESTION}{IO_ANSWER_EXTRA}");
            nt.templates = vec![template("Image Occlusion", IO_QUESTION, &answer)];
            nt
        }
    }
}
