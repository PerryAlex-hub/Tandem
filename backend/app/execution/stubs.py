"""Starter code for a contest problem.

A LeetCode problem arrives with starter code: a class and a method signature
to fill in. A contest problem has none -- you write a whole program that reads
standard input and prints an answer.

Opening an empty editor for those would be a small cruelty in a language like
Java or Rust, where the ceremony before you can read a token is most of the
work. So each language gets a skeleton with that ceremony already written:

  * a token reader, because contest input is whitespace-separated and rarely
    lines up with lines -- "5 2" then five lines is one case, not six
  * `solve`, holding one case's worth of work, which is the part to replace
  * output buffered and printed once at the end, because a problem with
    200,000 cases and a print per case times out in most of these languages

Every language gets the same three parts under the same names, so switching
language swaps the syntax and not the shape.

`solve` reads one integer and prints it. That is not an answer to anything,
but it does mean Run produces output the moment a problem opens, and it shows
where the input comes from and where the answer goes.

Where the driver loop comes from
--------------------------------
A third of these problems hand you every case at once: the first line is a
count, and the rest repeats. The statements say so in a set phrase -- "the
number of test cases" -- which is worth trusting: of the 384 problems in the
catalogue whose statement contains it, all 384 begin with a lone integer on
the first line. Those get a loop around `solve`; the rest call it once.
"""

import re

# Codeforces' own wording for a multi-case problem, near enough verbatim every
# time. Deliberately one narrow phrase: "each test case" also appears in
# single-case problems describing the judge's own cases, and guessing from the
# shape of the sample input cannot tell a case count from an array length.
_MULTI_TEST = re.compile(r"number of test cases", re.I)


def is_multi_test(statement: str | None) -> bool:
    """Does this problem hand you several cases in one run?"""
    return bool(_MULTI_TEST.search(statement or ""))


# Each template carries a {driver} hole: the one or two lines that call solve,
# which is the only part that differs between a single-case problem and a
# multi-case one.
_TEMPLATES: dict[str, str] = {
    "python": '''import sys

tokens = iter(sys.stdin.read().split())


def nxt() -> str:
    """The next whitespace-separated token of the input."""
    return next(tokens)


out = []


def solve() -> None:
    n = int(nxt())
    out.append(n)


{driver}

print("\\n".join(map(str, out)))
''',

    "javascript": '''const tokens = require('fs').readFileSync(0, 'utf8').split(/\\s+/).filter(Boolean);
let pos = 0;

/** The next whitespace-separated token of the input. */
const nxt = () => tokens[pos++];

const out = [];

function solve() {{
  const n = Number(nxt());
  out.push(n);
}}

{driver}

console.log(out.join('\\n'));
''',

    "typescript": '''const tokens: string[] = require('fs')
  .readFileSync(0, 'utf8')
  .split(/\\s+/)
  .filter(Boolean);
let pos = 0;

/** The next whitespace-separated token of the input. */
const nxt = (): string => tokens[pos++];

const out: string[] = [];

function solve(): void {{
  const n = Number(nxt());
  out.push(String(n));
}}

{driver}

console.log(out.join('\\n'));
''',

    "java": '''import java.io.*;
import java.util.*;

public class Main {{
    static BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
    static StringTokenizer tok = new StringTokenizer("");
    static StringBuilder out = new StringBuilder();

    /** The next whitespace-separated token of the input. */
    static String next() throws IOException {{
        while (!tok.hasMoreTokens()) tok = new StringTokenizer(in.readLine());
        return tok.nextToken();
    }}

    static int nextInt() throws IOException {{
        return Integer.parseInt(next());
    }}

    static void solve() throws IOException {{
        int n = nextInt();
        out.append(n).append('\\n');
    }}

    public static void main(String[] args) throws IOException {{
        {driver}

        System.out.print(out);
    }}
}}
''',

    "c++": '''#include <bits/stdc++.h>
using namespace std;

void solve() {{
    int n;
    cin >> n;
    cout << n << '\\n';
}}

int main() {{
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    {driver}
    return 0;
}}
''',

    "c": '''#include <stdio.h>

void solve(void) {{
    int n;
    if (scanf("%d", &n) != 1) return;
    printf("%d\\n", n);
}}

int main(void) {{
    {driver}
    return 0;
}}
''',

    "csharp": '''using System;
using System.Text;

class Program {{
    static string[] tokens = new string[0];
    static int pos = 0;
    static StringBuilder output = new StringBuilder();

    // The next whitespace-separated token of the input.
    static string Next() {{
        return tokens[pos++];
    }}

    static int NextInt() {{
        return int.Parse(Next());
    }}

    static void Solve() {{
        int n = NextInt();
        output.Append(n).Append('\\n');
    }}

    static void Main() {{
        tokens = Console.In.ReadToEnd().Split(
            new[] {{ ' ', '\\n', '\\r', '\\t' }}, StringSplitOptions.RemoveEmptyEntries);

        {driver}

        Console.Write(output);
    }}
}}
''',

    "go": '''package main

import (
\t"bufio"
\t"fmt"
\t"os"
)

var (
\tin  = bufio.NewReaderSize(os.Stdin, 1<<16)
\tout = bufio.NewWriter(os.Stdout)
)

func solve() {{
\tvar n int
\tfmt.Fscan(in, &n)
\tfmt.Fprintln(out, n)
}}

func main() {{
\tdefer out.Flush()

\t{driver}
}}
''',

    "rust": '''use std::io::{{self, Read, Write}};

type Tokens<'a> = std::str::SplitAsciiWhitespace<'a>;

fn solve(it: &mut Tokens, out: &mut impl Write) {{
    let n: i64 = it.next().unwrap().parse().unwrap();
    writeln!(out, "{{}}", n).unwrap();
}}

fn main() {{
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut it = input.split_ascii_whitespace();

    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    {driver}
}}
''',

    "kotlin": '''import java.io.*
import java.util.*

private val reader = BufferedReader(InputStreamReader(System.`in`))
private var tok = StringTokenizer("")
private val out = StringBuilder()

/** The next whitespace-separated token of the input. */
private fun next(): String {{
    while (!tok.hasMoreTokens()) tok = StringTokenizer(reader.readLine())
    return tok.nextToken()
}}

private fun nextInt(): Int = next().toInt()

private fun solve() {{
    val n = nextInt()
    out.append(n).append('\\n')
}}

fun main() {{
    {driver}

    print(out)
}}
''',

    "ruby": '''TOKENS = $stdin.read.split
$pos = 0

# The next whitespace-separated token of the input.
def nxt
  token = TOKENS[$pos]
  $pos += 1
  token
end

def nxt_int
  nxt.to_i
end

OUT = []

def solve
  n = nxt_int
  OUT << n
end

{driver}

puts OUT
''',

    "php": '''<?php
$tokens = preg_split('/\\s+/', trim(stream_get_contents(STDIN)), -1, PREG_SPLIT_NO_EMPTY);
$pos = 0;
$out = [];

/** The next whitespace-separated token of the input. */
function nxt() {{
    global $tokens, $pos;
    return $tokens[$pos++];
}}

function solve() {{
    global $out;
    $n = (int) nxt();
    $out[] = $n;
}}

{driver}

echo implode("\\n", $out), "\\n";
''',

    "swift": '''import Foundation

let data = FileHandle.standardInput.readDataToEndOfFile()
var tokens = (String(data: data, encoding: .utf8) ?? "")
    .split(whereSeparator: {{ $0 == " " || $0 == "\\n" || $0 == "\\r" || $0 == "\\t" }})
    .map(String.init)
var pos = 0
var out = ""

/// The next whitespace-separated token of the input.
func nxt() -> String {{
    defer {{ pos += 1 }}
    return tokens[pos]
}}

func nxtInt() -> Int {{
    return Int(nxt())!
}}

func solve() {{
    let n = nxtInt()
    out += "\\(n)\\n"
}}

{driver}

print(out, terminator: "")
''',
}

# Calling solve once, and calling it for each case the input announces. The
# indentation is whatever the template's {driver} sits at, so a second line
# carries its own.
_DRIVERS: dict[str, tuple[str, str]] = {
    "python": ("solve()", "for _ in range(int(nxt())):\n    solve()"),
    "javascript": ("solve();", "for (let t = Number(nxt()); t > 0; t--) solve();"),
    "typescript": ("solve();", "for (let t = Number(nxt()); t > 0; t--) solve();"),
    "java": ("solve();", "for (int t = nextInt(); t > 0; t--) solve();"),
    "c++": ("solve();", "int t;\n    cin >> t;\n    while (t--) solve();"),
    "c": ("solve();", "int t;\n    if (scanf(\"%d\", &t) != 1) return 0;\n    while (t--) solve();"),
    "csharp": ("Solve();", "for (int t = NextInt(); t > 0; t--) Solve();"),
    "go": ("solve()", "var t int\n\tfmt.Fscan(in, &t)\n\tfor ; t > 0; t-- {\n\t\tsolve()\n\t}"),
    "rust": (
        "solve(&mut it, &mut out);",
        "let t: usize = it.next().unwrap().parse().unwrap();\n"
        "    for _ in 0..t {\n        solve(&mut it, &mut out);\n    }",
    ),
    "kotlin": ("solve()", "repeat(nextInt()) { solve() }"),
    "ruby": ("solve", "nxt_int.times { solve }"),
    "php": ("solve();", "for ($t = (int) nxt(); $t > 0; $t--) solve();"),
    "swift": ("solve()", "for _ in 0..<nxtInt() {\n    solve()\n}"),
}


def stub_for(language: str, *, multi_test: bool = False) -> str:
    """The starter program for a language, or an empty editor if we have none.

    An empty editor is the right fallback: a wrong stub in a language someone
    knows better than we do is worse than no stub at all.
    """
    name = (language or "").strip().lower()
    template = _TEMPLATES.get(name)
    if template is None:
        return ""
    single, multi = _DRIVERS[name]
    return template.format(driver=multi if multi_test else single)


# Kept so that `from app.execution.stubs import STUBS` still means something:
# the single-case skeleton for each language, which is what the old constant
# held.
STUBS: dict[str, str] = {name: stub_for(name) for name in _TEMPLATES}
