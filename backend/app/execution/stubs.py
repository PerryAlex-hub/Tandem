"""Starter code for a contest problem.

A LeetCode problem arrives with starter code: a class and a method signature
to fill in. A contest problem has none -- you write a whole program that reads
standard input and prints an answer.

Opening an empty editor for those would be a small cruelty in a language like
Java or Rust, where the ceremony before you can read a line is most of the
work. So each language gets the smallest program that reads a line and prints
something: enough that Run does something the moment the problem opens, and
little enough that nobody has to delete much.
"""

STUBS: dict[str, str] = {
    "python": 'import sys\n\ndata = sys.stdin.read().split()\n\nprint(data)\n',
    "javascript": (
        "const data = require('fs').readFileSync(0, 'utf8').split(/\\s+/).filter(Boolean);\n\n"
        "console.log(data);\n"
    ),
    "typescript": (
        "const data: string[] = require('fs').readFileSync(0, 'utf8')\n"
        "  .split(/\\s+/).filter(Boolean);\n\n"
        "console.log(data);\n"
    ),
    "java": (
        "import java.util.*;\nimport java.io.*;\n\n"
        "public class Main {\n"
        "    public static void main(String[] args) throws IOException {\n"
        "        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));\n"
        "        StringBuilder out = new StringBuilder();\n\n"
        "        String line = in.readLine();\n"
        "        out.append(line).append('\\n');\n\n"
        "        System.out.print(out);\n"
        "    }\n}\n"
    ),
    "c++": (
        "#include <bits/stdc++.h>\nusing namespace std;\n\n"
        "int main() {\n"
        "    ios::sync_with_stdio(false);\n"
        "    cin.tie(nullptr);\n\n"
        "    int n;\n"
        "    if (!(cin >> n)) return 0;\n"
        "    cout << n << '\\n';\n"
        "    return 0;\n}\n"
    ),
    "c": (
        "#include <stdio.h>\n\n"
        "int main(void) {\n"
        "    int n;\n"
        "    if (scanf(\"%d\", &n) != 1) return 0;\n"
        "    printf(\"%d\\n\", n);\n"
        "    return 0;\n}\n"
    ),
    "csharp": (
        "using System;\n\n"
        "class Program {\n"
        "    static void Main() {\n"
        "        string line = Console.ReadLine();\n"
        "        Console.WriteLine(line);\n"
        "    }\n}\n"
    ),
    "go": (
        "package main\n\n"
        "import (\n\t\"bufio\"\n\t\"fmt\"\n\t\"os\"\n)\n\n"
        "func main() {\n"
        "\tin := bufio.NewReader(os.Stdin)\n"
        "\tout := bufio.NewWriter(os.Stdout)\n"
        "\tdefer out.Flush()\n\n"
        "\tvar n int\n"
        "\tif _, err := fmt.Fscan(in, &n); err != nil {\n\t\treturn\n\t}\n"
        "\tfmt.Fprintln(out, n)\n}\n"
    ),
    "rust": (
        "use std::io::{self, Read, Write};\n\n"
        "fn main() {\n"
        "    let mut input = String::new();\n"
        "    io::stdin().read_to_string(&mut input).unwrap();\n"
        "    let mut it = input.split_ascii_whitespace();\n\n"
        "    let stdout = io::stdout();\n"
        "    let mut out = stdout.lock();\n\n"
        "    if let Some(first) = it.next() {\n"
        "        writeln!(out, \"{}\", first).unwrap();\n"
        "    }\n}\n"
    ),
    "kotlin": (
        "fun main() {\n"
        "    val line = readLine() ?: return\n"
        "    println(line)\n"
        "}\n"
    ),
    "ruby": "data = $stdin.read.split\n\nputs data.inspect\n",
    "php": "<?php\n$data = preg_split('/\\s+/', trim(stream_get_contents(STDIN)), -1, PREG_SPLIT_NO_EMPTY);\n\nprint_r($data);\n",
    "swift": (
        "import Foundation\n\n"
        "guard let line = readLine() else { exit(0) }\n"
        "print(line)\n"
    ),
}


def stub_for(language: str) -> str:
    """The starter program for a language, or an empty editor if we have none.

    An empty editor is the right fallback: a wrong stub in a language someone
    knows better than we do is worse than no stub at all.
    """
    return STUBS.get((language or "").strip().lower(), "")
