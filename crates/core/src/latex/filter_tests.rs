//! Tests for the text filter (LATEX-GEN-a R1-a). The filter is a first filter, not the boundary:
//! these tests pin what it refuses and what it must keep accepting. The proof that containment,
//! not the filter, protects the user is in `process_tests.rs`:
//! `a_file_outside_the_work_folder_never_reaches_the_image`,
//! `the_read_limit_holds_with_either_layer_alone` and, on Unix,
//! `a_real_child_gets_the_read_limit_through_both_layers`.

use super::{forbidden_command, forbidden_header_command, forbidden_message};

#[test]
fn bypass_corpus_is_refused_by_the_text_filter() {
    for (tex, cmd) in [
        (r"\csname @@input\endcsname{/etc/hostname}", r"\csname"),
        (r"^^5cinput{/etc/hostname}", "^^"),
        (r"\makeatletter\@@input{x}", r"\makeatletter"),
        (r"\@@input{x}", r"\@input"),
        (r"\@input{x}", r"\@input"),
        (r"\@iinput{x}", r"\@input"),
        (r"\InputIfFileExists{x}{}{}", r"\InputIfFileExists"),
        // The `\includegraphics` strip used to join these into harmless words.
        (r"\def\includegraphicsx{/etc/hostname}", r"\def"),
        (r"\input\includegraphicsx", r"\input"),
        (r"\openin5=/etc/passwd \read5 to\x \x", r"\openin"),
        (r"\read5 to\x ", r"\read"),
        (r"\scantokens{\input x}", r"\input"),
        (r"\scantokens{abc}", r"\scantokens"),
    ] {
        assert_eq!(forbidden_command(tex), Some(cmd), "{tex}");
    }
}

#[test]
fn a_listed_command_as_the_last_token_is_refused() {
    // In the document a newline and the footer follow the expression, so a command needs
    // nothing after it here to take effect.
    for (tex, cmd) in [
        (r"x \input", r"\input"),
        (r"\write18", r"\write18"),
        (r"$x$\special", r"\special"),
        (r"\@@input", r"\@input"),
    ] {
        assert_eq!(forbidden_command(tex), Some(cmd), "{tex}");
    }
}

#[test]
fn the_refusal_names_what_matched_and_advises_a_package_only_for_a_command() {
    // The package advice (move the command into a package) fits a named command. `^^` is notation and
    // `\@input` names a family of internal commands, so their messages carry no such advice.
    let command = forbidden_message(r"\input");
    assert!(
        command.contains(r"'\input'") && command.contains("package"),
        "{command}"
    );
    for bad in ["^^", r"\@input"] {
        let message = forbidden_message(bad);
        assert!(message.contains(&format!("'{bad}'")), "{message}");
        assert!(!message.contains("package"), "{message}");
    }
}

#[test]
fn special_is_refused_in_expressions_as_a_first_filter() {
    // `\special` hands data to the converters. This filter is bypassable (TeX can build the name
    // without writing it); the converter argument lists are what contain it.
    for tex in [
        r"\special{x}",
        r"a \special {x} b",
        "\\special\n{x}",
        r"$x$\special{x}",
    ] {
        assert_eq!(forbidden_command(tex), Some(r"\special"), "{tex}");
    }
    // A longer command name is not `\special`.
    assert_eq!(forbidden_command(r"\specialchar{x} \specials"), None);
}

#[test]
fn header_refuses_specials_other_than_the_stock_papersize_one() {
    for text in [
        r"\special{x}",
        r"\special{papersize=3in,5in}\special{x}",
        r"\special {x}",
        r"\special",
        r"\special{ papersize=3in,5in}",
    ] {
        assert_eq!(forbidden_header_command(text), Some(r"\special"), "{text}");
    }
    for ok in [
        r"\special{papersize=3in,5in}",
        "\\special{papersize=3in,5in}\n\\usepackage{x}\n\\special{papersize=1in,1in}",
        r"\specialchar",
    ] {
        assert_eq!(forbidden_header_command(ok), None, "{ok}");
    }
}

#[test]
fn includegraphics_is_accepted_and_not_stripped() {
    for ok in [
        r"\includegraphics[width=2cm]{pic.png}",
        r"\includegraphics{a.png}",
        r"x \includegraphics{a.png} y",
    ] {
        assert_eq!(forbidden_command(ok), None, "{ok}");
        assert_eq!(forbidden_header_command(ok), None, "{ok}");
    }
}

#[test]
fn common_math_and_stock_headers_still_pass() {
    for ok in [
        r"\frac{a}{b} + \sum_{i=0}^{n} x_i",
        r"\begin{align} a &= b \\ c &= d \end{align}",
        r"\newcommand{\R}{\mathbb{R}} \R",
        r"\mathbb{Z} \text{ is a ring}",
        r"\usepackage[utf8]{inputenc}",
        r"\inputenc \defined \readable \readme",
    ] {
        assert_eq!(forbidden_command(ok), None, "{ok}");
    }
    let pre = "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\
               \\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\
               \\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n";
    assert_eq!(forbidden_header_command(pre), None);
    assert_eq!(forbidden_header_command("\\end{document}"), None);
}

#[test]
fn header_list_refuses_file_read_primitives_but_allows_csname_and_def() {
    for (text, cmd) in [
        (r"\InputIfFileExists{x}{}{}", r"\InputIfFileExists"),
        (r"\@@input{x}", r"\@input"),
        (r"\@input x", r"\@input"),
        (r"\@iinput{x}", r"\@input"),
        (r"\scantokens{x}", r"\scantokens"),
        (r"\openin3=x", r"\openin"),
        (r"\begin{document}\scantokens", r"\scantokens"),
    ] {
        assert_eq!(forbidden_header_command(text), Some(cmd), "{text}");
    }
    // Real headers and packages use these; containment, not this list, is the boundary.
    for ok in [
        r"\def\x{1}",
        r"\csname relax\endcsname",
        r"\catcode`\@=11",
        r"\catcode`\^^M=10",
        r"\makeatletter\let\x\relax\makeatother",
        r"\loop\ifnum1<0\repeat",
        r"\shipout\box0",
        r"\usepackage{graphicx}\newcommand{\a}{b}",
    ] {
        assert_eq!(forbidden_header_command(ok), None, "{ok}");
    }
}
