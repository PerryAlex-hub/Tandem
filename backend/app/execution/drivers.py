"""Running a submitted method in a language other than Python.

The Python harness embeds the cases in the source as a literal and calls the
method. That does not generalise: Java has to know an argument is an `int[]`
before it can build one, and no amount of embedding changes that.

So a driver is generated per language from the problem's signature. Each one:

  * reads the cases from **stdin**, in the line format sigtypes writes, which
    needs nothing but the language's own line reader -- no JSON parser, which
    Java, C# and C++ do not have;
  * builds each argument with the declared type taken from that language's own
    starter snippet, so the generated call compiles against the user's method;
  * prints one line per case, `__TANDEM__` then JSON, which every language can
    write with string concatenation.

The result is that grading compares Python values in exactly one place, and
nine languages are nine ways of producing them. The native types were checked
against all 2,330 gradable snippets in each language before any of this was
written, so `int[]` here really is `[]int` there.

Python is deliberately absent: it keeps the older harness, which needs no
signature at all and so still grades the problems whose Java types this module
would refuse.
"""

import re

from app.execution.langsig import Signature
from app.execution.sigtypes import CType

RESULT_PREFIX = "__TANDEM__"


class DriverError(Exception):
    """The signature cannot be driven in this language."""


# ── Native type names, verified against every snippet in the catalogue ───────

_GO = {"int": "int", "long": "int64", "double": "float64",
       "bool": "bool", "string": "string", "char": "byte"}
_CPP = {"int": "int", "long": "long long", "double": "double",
        "bool": "bool", "string": "string", "char": "char"}
_CS = {"int": "int", "long": "long", "double": "double",
       "bool": "bool", "string": "string", "char": "char"}
_TS = {"int": "number", "long": "number", "double": "number",
       "bool": "boolean", "string": "string", "char": "string"}

# The reader to call for one scalar, per language.
_SCALAR = {
    "javascript": {"int": "__int()", "long": "__int()", "double": "__float()",
                   "bool": "__bool()", "string": "__text()", "char": "__text()"},
    "go": {"int": "__int()", "long": "__int64()", "double": "__float()",
           "bool": "__bool()", "string": "__text()", "char": "__char()"},
    "java": {"int": "__int()", "long": "__long()", "double": "__double()",
             "bool": "__bool()", "string": "__text()", "char": "__char()"},
    "cpp": {"int": "__int()", "long": "__long()", "double": "__double()",
            "bool": "__bool()", "string": "__text()", "char": "__char()"},
}
_SCALAR["typescript"] = _SCALAR["javascript"]
_SCALAR["csharp"] = _SCALAR["java"]


def _go_type(c: CType) -> str:
    return "[]" * c.dims + _GO[c.base]


def _cpp_type(c: CType) -> str:
    text = _CPP[c.base]
    for _ in range(c.dims):
        text = f"vector<{text}>"
    return text


def _ts_type(c: CType) -> str:
    return _TS[c.base] + "[]" * c.dims


def _cs_type(java_text: str, c: CType) -> str:
    """C# mirrors Java's own choice: List<Integer> there is IList<int> here."""
    text = java_text.strip()
    if text.startswith("final "):
        text = text[6:].strip()
    if text.startswith("List<") and text.endswith(">"):
        inner = text[5:-1].strip()
        return "IList<" + _cs_type(inner, CType(c.base, max(c.dims - 1, 0))) + ">"
    return _CS[c.base] + "[]" * c.dims


# ─────────────────────────────────────────────────────────────────────────────
# JavaScript and TypeScript
# ─────────────────────────────────────────────────────────────────────────────

_JS_HELPERS = """
const __data = require('fs').readFileSync(0, 'utf8').split('\\n');
let __ptr = 0;
function __line() { const s = __data[__ptr++]; return s === undefined ? '' : s.replace(/\\r$/, ''); }
function __int() { return parseInt(__line(), 10); }
function __float() { return parseFloat(__line()); }
function __bool() { return __line().trim() === 'true'; }
function __text() { return __line(); }
function __count() { return parseInt(__line(), 10); }
"""


def _js_reader(c: CType) -> str:
    read = _SCALAR["javascript"][c.base]
    for _ in range(c.dims):
        read = f"__list(() => {read})"
    return read


def _javascript(code: str, method: str, sig: Signature, typed: bool) -> str:
    list_helper = (
        "function __list<T>(read: () => T): T[] "
        if typed else "function __list(read) "
    ) + "{ const n = __count(); const out = []; for (let i = 0; i < n; i++) out.push(read()); return out; }"

    args = []
    for index, ctype in enumerate(sig.params):
        annotation = f": {_ts_type(ctype)}" if typed else ""
        args.append(f"  const __a{index}{annotation} = {_js_reader(ctype)};")

    call = f"{method}({', '.join(f'__a{i}' for i in range(len(sig.params)))})"
    catch = "(__e: any)" if typed else "(__e)"
    declare = "let __v: any" if typed else "let __v"

    return f"""{code.rstrip()}

/* ---- Tandem driver ---- */
{_JS_HELPERS}{list_helper}

const __cases = __count();
for (let __c = 0; __c < __cases; __c++) {{
{chr(10).join(args)}
  try {{
    {declare} = {call};
    if (__v === undefined) __v = null;
    console.log("{RESULT_PREFIX}" + JSON.stringify({{ ok: __v }}));
  }} catch {catch} {{
    const __m = (__e && __e.name ? __e.name : "Error") + ": " +
                (__e && __e.message ? __e.message : String(__e));
    console.log("{RESULT_PREFIX}" + JSON.stringify({{ err: __m }}));
  }}
}}
"""


# ─────────────────────────────────────────────────────────────────────────────
# Ruby
# ─────────────────────────────────────────────────────────────────────────────

_RUBY_HELPERS = '''
require 'json'
$__data = $stdin.read.split("\\n", -1)
$__ptr = 0
def __line; s = $__data[$__ptr]; $__ptr += 1; (s || "").sub(/\\r\\z/, ""); end
def __int; __line.to_i; end
def __float; __line.to_f; end
def __bool; __line.strip == "true"; end
def __text; __line; end
def __count; __line.to_i; end
def __list; n = __count; (0...n).map { yield }; end
'''


def _ruby_reader(c: CType) -> str:
    read = {"int": "__int", "long": "__int", "double": "__float",
            "bool": "__bool", "string": "__text", "char": "__text"}[c.base]
    for _ in range(c.dims):
        read = f"__list {{ {read} }}"
    return read


def _ruby(code: str, method: str, sig: Signature) -> str:
    args = [f"  __a{i} = {_ruby_reader(c)}" for i, c in enumerate(sig.params)]
    call = f"{method}({', '.join(f'__a{i}' for i in range(len(sig.params)))})"
    return f"""{code.rstrip()}

# ---- Tandem driver ----
{_RUBY_HELPERS}
__cases = __count
__cases.times do
{chr(10).join(args)}
  begin
    __v = {call}
    puts "{RESULT_PREFIX}" + JSON.generate({{"ok" => __v}})
  rescue Exception => __e
    puts "{RESULT_PREFIX}" + JSON.generate({{"err" => "#{{__e.class}}: #{{__e.message}}"}})
  end
end
"""


# ─────────────────────────────────────────────────────────────────────────────
# PHP
# ─────────────────────────────────────────────────────────────────────────────

_PHP_HELPERS = '''
$__data = explode("\\n", file_get_contents("php://stdin"));
$__ptr = 0;
function __line() { global $__data, $__ptr; $s = $__data[$__ptr++] ?? ""; return rtrim($s, "\\r"); }
function __int() { return intval(__line()); }
function __float() { return floatval(__line()); }
function __bool() { return trim(__line()) === "true"; }
function __text() { return __line(); }
function __count() { return intval(__line()); }
function __list($read) { $n = __count(); $o = []; for ($i = 0; $i < $n; $i++) { $o[] = $read(); } return $o; }
'''


def _php_reader(c: CType) -> str:
    read = {"int": "__int()", "long": "__int()", "double": "__float()",
            "bool": "__bool()", "string": "__text()", "char": "__text()"}[c.base]
    for _ in range(c.dims):
        read = f"__list(function() {{ return {read}; }})"
    return read


def _php(code: str, method: str, sig: Signature) -> str:
    args = [f"  $__a{i} = {_php_reader(c)};" for i, c in enumerate(sig.params)]
    call = f"$__sol->{method}({', '.join(f'$__a{i}' for i in range(len(sig.params)))})"
    return f"""<?php
{code.rstrip()}

/* ---- Tandem driver ---- */
{_PHP_HELPERS}
$__cases = __count();
for ($__c = 0; $__c < $__cases; $__c++) {{
{chr(10).join(args)}
  try {{
    $__sol = new Solution();
    $__v = {call};
    echo "{RESULT_PREFIX}" . json_encode(["ok" => $__v]) . "\\n";
  }} catch (Throwable $__e) {{
    echo "{RESULT_PREFIX}" . json_encode(["err" => get_class($__e) . ": " . $__e->getMessage()]) . "\\n";
  }}
}}
"""


# ─────────────────────────────────────────────────────────────────────────────
# Go
# ─────────────────────────────────────────────────────────────────────────────

_GO_HELPERS = '''
var __rd = bufio.NewReader(os.Stdin)

func __line() string {
	s, err := __rd.ReadString('\\n')
	if err != nil && s == "" {
		return ""
	}
	return strings.TrimRight(s, "\\r\\n")
}
func __int() int        { v, _ := strconv.Atoi(strings.TrimSpace(__line())); return v }
func __int64() int64    { v, _ := strconv.ParseInt(strings.TrimSpace(__line()), 10, 64); return v }
func __float() float64  { v, _ := strconv.ParseFloat(strings.TrimSpace(__line()), 64); return v }
func __bool() bool      { return strings.TrimSpace(__line()) == "true" }
func __text() string    { return __line() }
func __char() byte      { s := __line(); if len(s) == 0 { return 32 }; return s[0] }
func __count() int      { v, _ := strconv.Atoi(strings.TrimSpace(__line())); return v }
'''


def _go_readers(sig: Signature) -> tuple[list[str], list[str]]:
    """A reader function per argument, named by position."""
    functions, calls = [], []
    for index, ctype in enumerate(sig.params):
        name = f"__arg{index}"
        calls.append(f"{name}()")
        if ctype.dims == 0:
            functions.append(
                f"func {name}() {_go_type(ctype)} {{ return {_SCALAR['go'][ctype.base]} }}"
            )
            continue

        inner = CType(ctype.base, ctype.dims - 1)
        element = (_SCALAR["go"][ctype.base] if ctype.dims == 1
                   else f"{name}_row()")
        if ctype.dims == 2:
            functions.append(
                f"func {name}_row() {_go_type(inner)} {{\n"
                f"\tn := __count()\n\to := make({_go_type(inner)}, n)\n"
                f"\tfor i := 0; i < n; i++ {{ o[i] = {_SCALAR['go'][ctype.base]} }}\n"
                f"\treturn o\n}}"
            )
        functions.append(
            f"func {name}() {_go_type(ctype)} {{\n"
            f"\tn := __count()\n\to := make({_go_type(ctype)}, n)\n"
            f"\tfor i := 0; i < n; i++ {{ o[i] = {element} }}\n"
            f"\treturn o\n}}"
        )
    return functions, calls


def _go_result(sig: Signature) -> str:
    """Turn the returned value into something json.Marshal renders correctly.

    Two Go-specific corrections. A nil slice marshals to `null`, but in Go a
    nil slice *is* the empty list -- `var out []int` with nothing appended is
    how every correct solution spells it -- so it is replaced with an empty
    one. And `[]byte` marshals to base64, which is right for bytes and wrong
    for the characters this catalogue uses them to mean.
    """
    ret = sig.ret
    if ret.dims == 0:
        if ret.base == "char":
            return "\t__out := string([]byte{__v})\n"
        return "\t__out := __v\n"

    lines = ["\t__out := __v\n"]
    if ret.dims == 1:
        lines.append(f"\tif __out == nil {{ __out = {_go_type(ret)}{{}} }}\n")
        if ret.base == "char":
            lines.append("\t__chars := make([]string, len(__out))\n")
            lines.append("\tfor i, b := range __out { __chars[i] = string([]byte{b}) }\n")
            lines.append("\t__res := __chars\n")
            return "".join(lines)
    else:
        lines.append(f"\tif __out == nil {{ __out = {_go_type(ret)}{{}} }}\n")
        lines.append(f"\tfor i := range __out {{ if __out[i] == nil {{ "
                     f"__out[i] = {_go_type(CType(ret.base, 1))}{{}} }} }}\n")
        if ret.base == "char":
            lines.append("\t__chars := make([][]string, len(__out))\n")
            lines.append("\tfor i, row := range __out {\n")
            lines.append("\t\t__chars[i] = make([]string, len(row))\n")
            lines.append("\t\tfor j, b := range row { __chars[i][j] = string([]byte{b}) }\n")
            lines.append("\t}\n")
            lines.append("\t__res := __chars\n")
            return "".join(lines)

    lines.append("\t__res := __out\n")
    return "".join(lines)


# Imports the driver itself needs. Go rejects an unused import, so anything
# added for the user's benefit has to be referenced too -- see below.
_GO_OWN_IMPORTS = ["bufio", "encoding/json", "fmt", "os", "strconv", "strings"]

# Packages a LeetCode solution reaches for often. The snippet LeetCode ships
# is a bare function with nowhere to put an import, so without these a
# one-line `sort.Ints(nums)` would not compile.
_GO_EXTRA_IMPORTS = {"sort": "sort.Ints", "math": "math.Abs"}

_GO_IMPORT_BLOCK = re.compile(
    r'^import\s*\(([^)]*)\)\s*$|^import\s+("[^"]+")\s*$', re.MULTILINE
)


def _go_hoist_imports(code: str) -> tuple[str, list[str]]:
    """Lift any import the user wrote up to where Go insists it goes.

    Their code is pasted below the driver's own import block, so an import
    left where they typed it is a syntax error. Rather than fail them for
    writing ordinary Go, it is moved.
    """
    found: list[str] = []

    def take(match: re.Match) -> str:
        body = match.group(1) or match.group(2) or ""
        for line in body.splitlines():
            line = line.strip().rstrip(",")
            if not line or line.startswith("//"):
                continue
            # `alias "pkg"` keeps its alias; a bare `"pkg"` is just the path.
            found.append(line)
        return ""

    return _GO_IMPORT_BLOCK.sub(take, code), found


def _go(code: str, method: str, sig: Signature) -> str:
    functions, calls = _go_readers(sig)
    result = _go_result(sig)
    value = "__res" if "__res" in result else "__out"

    code, hoisted = _go_hoist_imports(code)
    paths = {line.split()[-1].strip('"') for line in hoisted}
    imports = [f'\t"{name}"' for name in _GO_OWN_IMPORTS if name not in paths]
    imports += [f'\t"{name}"' for name in _GO_EXTRA_IMPORTS if name not in paths]
    imports += [f"\t{line}" for line in hoisted]

    # Keep the pre-provided packages "used", which Go requires even of an
    # import nobody has called yet.
    keep_used = "\n".join(
        f"var _ = {expression}"
        for name, expression in _GO_EXTRA_IMPORTS.items()
        if name not in paths
    )

    return f"""package main

import (
{chr(10).join(imports)}
)

{keep_used}

{code.rstrip()}

/* ---- Tandem driver ---- */
{_GO_HELPERS}
{chr(10).join(functions)}

func __case() {{
{chr(10).join(f'	__a{i} := {call}' for i, call in enumerate(calls))}
	defer func() {{
		if r := recover(); r != nil {{
			b, _ := json.Marshal(map[string]string{{"err": fmt.Sprint(r)}})
			fmt.Println("{RESULT_PREFIX}" + string(b))
		}}
	}}()
	__v := {method}({', '.join(f'__a{i}' for i in range(len(sig.params)))})
{result}	b, _ := json.Marshal(map[string]interface{{}}{{"ok": {value}}})
	fmt.Println("{RESULT_PREFIX}" + string(b))
}}

func main() {{
	__cases := __count()
	for __c := 0; __c < __cases; __c++ {{
		__case()
	}}
}}
"""


# ─────────────────────────────────────────────────────────────────────────────
# Java
# ─────────────────────────────────────────────────────────────────────────────

_JAVA_HELPERS = '''
    static java.io.BufferedReader __rd =
        new java.io.BufferedReader(new java.io.InputStreamReader(System.in));
    static String __line() {
        try { String s = __rd.readLine(); return s == null ? "" : s; }
        catch (java.io.IOException e) { return ""; }
    }
    static int __int()        { return Integer.parseInt(__line().trim()); }
    static long __long()      { return Long.parseLong(__line().trim()); }
    static double __double()  { return Double.parseDouble(__line().trim()); }
    static boolean __bool()   { return __line().trim().equals("true"); }
    static String __text()    { return __line(); }
    static char __char()      { String s = __line(); return s.isEmpty() ? ' ' : s.charAt(0); }
    static int __count()      { return Integer.parseInt(__line().trim()); }
    static String __esc(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\\\') b.append('\\\\').append(c);
            else if (c == '\\n') b.append("\\\\n");
            else if (c == '\\r') b.append("\\\\r");
            else if (c == '\\t') b.append("\\\\t");
            else if (c < 0x20) b.append(String.format("\\\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
'''


def _java_is_list(text: str) -> bool:
    return text.strip().startswith("List<")


def _java_inner(text: str) -> str:
    text = text.strip()
    if _java_is_list(text):
        return text[5:-1].strip()
    return text[:-2].strip()


def _java_reader(name: str, decl: str, ctype: CType, out: list[str]) -> None:
    """Emit a method `name()` returning `decl`, built from the input stream."""
    if ctype.dims == 0:
        out.append(f"    static {decl} {name}() {{ return {_SCALAR['java'][ctype.base]}; }}")
        return

    inner_decl = _java_inner(decl)
    inner_type = CType(ctype.base, ctype.dims - 1)
    _java_reader(f"{name}_e", inner_decl, inner_type, out)

    if _java_is_list(decl):
        out.append(
            f"    static {decl} {name}() {{\n"
            f"        int n = __count();\n"
            f"        {decl} o = new ArrayList<>();\n"
            f"        for (int i = 0; i < n; i++) o.add({name}_e());\n"
            f"        return o;\n    }}"
        )
    else:
        # `new int[n][]` for a 2-D array, `new int[n]` for a 1-D one.
        base = decl[:-2]
        allocation = f"new {base}[n]" if ctype.dims == 1 else f"new {base[:-2]}[n][]"
        out.append(
            f"    static {decl} {name}() {{\n"
            f"        int n = __count();\n"
            f"        {decl} o = {allocation};\n"
            f"        for (int i = 0; i < n; i++) o[i] = {name}_e();\n"
            f"        return o;\n    }}"
        )


def _java_writer(name: str, decl: str, ctype: CType, out: list[str]) -> None:
    """Emit a method `name(decl v)` returning that value as JSON text."""
    if ctype.dims == 0:
        body = {
            "int": "String.valueOf(v)",
            "long": "String.valueOf(v)",
            "double": "String.valueOf(v)",
            "bool": "v ? \"true\" : \"false\"",
            "string": "__esc(v)",
            "char": "__esc(String.valueOf(v))",
        }[ctype.base]
        out.append(f"    static String {name}({decl} v) {{ return {body}; }}")
        return

    inner_decl = _java_inner(decl)
    _java_writer(f"{name}_e", inner_decl, CType(ctype.base, ctype.dims - 1), out)
    loop = (
        "        boolean first = true;\n"
        f"        for ({inner_decl} e : v) {{ if (!first) b.append(','); first = false; "
        f"b.append({name}_e(e)); }}\n"
    )
    out.append(
        f"    static String {name}({decl} v) {{\n"
        f"        if (v == null) return \"null\";\n"
        f"        StringBuilder b = new StringBuilder(\"[\");\n"
        f"{loop}"
        f"        return b.append(']').toString();\n    }}"
    )


def _java(code: str, method: str, sig: Signature) -> str:
    readers: list[str] = []
    for index, (decl, ctype) in enumerate(zip(sig.java_params, sig.params)):
        _java_reader(f"__arg{index}", decl, ctype, readers)

    writers: list[str] = []
    _java_writer("__json", sig.java_ret, sig.ret, writers)

    args = "\n".join(
        f"            {decl} __a{i} = __arg{i}();"
        for i, decl in enumerate(sig.java_params)
    )
    call = f"new Solution().{method}({', '.join(f'__a{i}' for i in range(len(sig.params)))})"

    return f"""import java.util.*;

{code.rstrip()}

/* ---- Tandem driver ---- */
public class Main {{
{_JAVA_HELPERS}
{chr(10).join(readers)}

{chr(10).join(writers)}

    public static void main(String[] __argv) {{
        int cases = __count();
        for (int c = 0; c < cases; c++) {{
{args}
            try {{
                {sig.java_ret} __v = {call};
                System.out.println("{RESULT_PREFIX}{{\\"ok\\":" + __json(__v) + "}}");
            }} catch (Throwable __e) {{
                String __m = __e.getClass().getSimpleName() +
                    (__e.getMessage() == null ? "" : ": " + __e.getMessage());
                System.out.println("{RESULT_PREFIX}{{\\"err\\":" + __esc(__m) + "}}");
            }}
        }}
    }}
}}
"""


# ─────────────────────────────────────────────────────────────────────────────
# C#
# ─────────────────────────────────────────────────────────────────────────────

_CS_HELPERS = '''
    static string __line() { var s = Console.ReadLine(); return s == null ? "" : s; }
    static int __int()       { return int.Parse(__line().Trim()); }
    static long __long()     { return long.Parse(__line().Trim()); }
    static double __double() { return double.Parse(__line().Trim(),
                                   System.Globalization.CultureInfo.InvariantCulture); }
    static bool __bool()     { return __line().Trim() == "true"; }
    static string __text()   { return __line(); }
    static char __char()     { var s = __line(); return s.Length == 0 ? ' ' : s[0]; }
    static int __count()     { return int.Parse(__line().Trim()); }
    static string __esc(string s) {
        if (s == null) return "null";
        var b = new StringBuilder("\\"");
        foreach (char c in s) {
            if (c == '"' || c == '\\\\') b.Append('\\\\').Append(c);
            else if (c == '\\n') b.Append("\\\\n");
            else if (c == '\\r') b.Append("\\\\r");
            else if (c == '\\t') b.Append("\\\\t");
            else if (c < 0x20) b.AppendFormat("\\\\u{0:x4}", (int) c);
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }
'''


def _cs_is_list(text: str) -> bool:
    return text.strip().startswith("IList<")


def _cs_inner(text: str) -> str:
    text = text.strip()
    if _cs_is_list(text):
        return text[6:-1].strip()
    return text[:-2].strip()


def _cs_reader(name: str, decl: str, ctype: CType, out: list[str]) -> None:
    if ctype.dims == 0:
        out.append(f"    static {decl} {name}() {{ return {_SCALAR['csharp'][ctype.base]}; }}")
        return

    inner_decl = _cs_inner(decl)
    _cs_reader(f"{name}_e", inner_decl, CType(ctype.base, ctype.dims - 1), out)

    if _cs_is_list(decl):
        out.append(
            f"    static {decl} {name}() {{\n"
            f"        int n = __count();\n"
            f"        var o = new List<{inner_decl}>();\n"
            f"        for (int i = 0; i < n; i++) o.Add({name}_e());\n"
            f"        return o;\n    }}"
        )
    else:
        # C# writes the length on the *outermost* rank: `new int[n][]`, never
        # `new int[][n]`, so the element type has to be taken apart first.
        element, brackets = inner_decl, ""
        while element.endswith("[]"):
            element, brackets = element[:-2], brackets + "[]"
        out.append(
            f"    static {decl} {name}() {{\n"
            f"        int n = __count();\n"
            f"        var o = new {element}[n]{brackets};\n"
            f"        for (int i = 0; i < n; i++) o[i] = {name}_e();\n"
            f"        return o;\n    }}"
        )


def _cs_writer(name: str, decl: str, ctype: CType, out: list[str]) -> None:
    if ctype.dims == 0:
        body = {
            "int": "v.ToString()",
            "long": "v.ToString()",
            "double": "v.ToString(\"R\", System.Globalization.CultureInfo.InvariantCulture)",
            "bool": "v ? \"true\" : \"false\"",
            "string": "__esc(v)",
            "char": "__esc(v.ToString())",
        }[ctype.base]
        out.append(f"    static string {name}({decl} v) {{ return {body}; }}")
        return

    inner_decl = _cs_inner(decl)
    _cs_writer(f"{name}_e", inner_decl, CType(ctype.base, ctype.dims - 1), out)
    out.append(
        f"    static string {name}({decl} v) {{\n"
        f"        if (v == null) return \"null\";\n"
        f"        var b = new StringBuilder(\"[\");\n"
        f"        bool first = true;\n"
        f"        foreach ({inner_decl} e in v) {{ if (!first) b.Append(','); "
        f"first = false; b.Append({name}_e(e)); }}\n"
        f"        return b.Append(']').ToString();\n    }}"
    )


def _csharp(code: str, method: str, sig: Signature) -> str:
    decls = [_cs_type(text, ctype) for text, ctype in zip(sig.java_params, sig.params)]
    ret_decl = _cs_type(sig.java_ret, sig.ret)

    readers: list[str] = []
    for index, (decl, ctype) in enumerate(zip(decls, sig.params)):
        _cs_reader(f"__arg{index}", decl, ctype, readers)

    writers: list[str] = []
    _cs_writer("__json", ret_decl, sig.ret, writers)

    args = "\n".join(f"            {decl} __a{i} = __arg{i}();" for i, decl in enumerate(decls))
    call = f"new Solution().{method}({', '.join(f'__a{i}' for i in range(len(sig.params)))})"

    return f"""using System;
using System.Collections.Generic;
using System.Text;

{code.rstrip()}

/* ---- Tandem driver ---- */
public class __TandemRunner {{
{_CS_HELPERS}
{chr(10).join(readers)}

{chr(10).join(writers)}

    public static void Main() {{
        int cases = __count();
        for (int c = 0; c < cases; c++) {{
{args}
            try {{
                {ret_decl} __v = {call};
                Console.WriteLine("{RESULT_PREFIX}{{\\"ok\\":" + __json(__v) + "}}");
            }} catch (Exception __e) {{
                Console.WriteLine("{RESULT_PREFIX}{{\\"err\\":" +
                    __esc(__e.GetType().Name + ": " + __e.Message) + "}}");
            }}
        }}
    }}
}}
"""


# ─────────────────────────────────────────────────────────────────────────────
# C++
# ─────────────────────────────────────────────────────────────────────────────
#
# Templates make this the shortest of the typed drivers: one function template
# covers every depth of vector, so only the scalars need writing out.

_CPP_HELPERS = r'''
static string __line() {
    string s;
    if (!getline(cin, s)) return "";
    if (!s.empty() && s.back() == '\r') s.pop_back();
    return s;
}
static int __int()          { return (int) strtoll(__line().c_str(), nullptr, 10); }
static long long __long()   { return strtoll(__line().c_str(), nullptr, 10); }
static double __double()    { return strtod(__line().c_str(), nullptr); }
static bool __bool()        { string s = __line(); return s == "true"; }
static string __text()      { return __line(); }
static char __char()        { string s = __line(); return s.empty() ? ' ' : s[0]; }
static int __count()        { return (int) strtoll(__line().c_str(), nullptr, 10); }

static string __esc(const string& s) {
    string o = "\"";
    char buf[8];
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') { o += '\\'; o += (char) c; }
        else if (c == '\n') o += "\\n";
        else if (c == '\r') o += "\\r";
        else if (c == '\t') o += "\\t";
        else if (c < 0x20) { snprintf(buf, sizeof buf, "\\u%04x", c); o += buf; }
        else o += (char) c;
    }
    return o + "\"";
}

static string __j(int v)            { return to_string(v); }
static string __j(long long v)      { return to_string(v); }
static string __j(bool v)           { return v ? "true" : "false"; }
static string __j(char v)           { return __esc(string(1, v)); }
static string __j(const string& v)  { return __esc(v); }
static string __j(double v) {
    ostringstream o;
    o << setprecision(15) << v;
    return o.str();
}
template <class T> static string __j(const vector<T>& v) {
    string o = "[";
    for (size_t i = 0; i < v.size(); i++) { if (i) o += ","; o += __j(v[i]); }
    return o + "]";
}
static string __j(const vector<bool>& v) {
    string o = "[";
    for (size_t i = 0; i < v.size(); i++) { if (i) o += ","; o += (v[i] ? "true" : "false"); }
    return o + "]";
}
'''


def _cpp_readers(sig: Signature) -> list[str]:
    functions: list[str] = []
    for index, ctype in enumerate(sig.params):
        name = f"__arg{index}"
        if ctype.dims == 0:
            functions.append(
                f"static {_cpp_type(ctype)} {name}() {{ return {_SCALAR['cpp'][ctype.base]}; }}"
            )
            continue
        inner = CType(ctype.base, ctype.dims - 1)
        element = _SCALAR["cpp"][ctype.base] if ctype.dims == 1 else f"{name}_e()"
        if ctype.dims == 2:
            functions.append(
                f"static {_cpp_type(inner)} {name}_e() {{\n"
                f"    int n = __count();\n    {_cpp_type(inner)} o(n);\n"
                f"    for (int i = 0; i < n; i++) o[i] = {_SCALAR['cpp'][ctype.base]};\n"
                f"    return o;\n}}"
            )
        functions.append(
            f"static {_cpp_type(ctype)} {name}() {{\n"
            f"    int n = __count();\n    {_cpp_type(ctype)} o(n);\n"
            f"    for (int i = 0; i < n; i++) o[i] = {element};\n"
            f"    return o;\n}}"
        )
    return functions


def _cpp(code: str, method: str, sig: Signature) -> str:
    readers = _cpp_readers(sig)
    args = "\n".join(
        f"        {_cpp_type(c)} __a{i} = __arg{i}();" for i, c in enumerate(sig.params)
    )
    call = f"__sol.{method}({', '.join(f'__a{i}' for i in range(len(sig.params)))})"

    return f"""#include <bits/stdc++.h>
using namespace std;

{code.rstrip()}

/* ---- Tandem driver ---- */
{_CPP_HELPERS}
{chr(10).join(readers)}

int main() {{
    ios_base::sync_with_stdio(false);
    int cases = __count();
    for (int c = 0; c < cases; c++) {{
{args}
        try {{
            Solution __sol;
            {_cpp_type(sig.ret)} __v = {call};
            cout << "{RESULT_PREFIX}{{\\"ok\\":" << __j(__v) << "}}" << "\\n";
        }} catch (const exception& __e) {{
            cout << "{RESULT_PREFIX}{{\\"err\\":" << __esc(string(__e.what())) << "}}" << "\\n";
        }} catch (...) {{
            cout << "{RESULT_PREFIX}{{\\"err\\":\\"the program threw\\"}}" << "\\n";
        }}
    }}
    cout.flush();
    return 0;
}}
"""


# ─────────────────────────────────────────────────────────────────────────────

_BUILDERS = {
    "javascript": lambda code, m, s: _javascript(code, m, s, typed=False),
    "typescript": lambda code, m, s: _javascript(code, m, s, typed=True),
    "ruby": _ruby,
    "php": _php,
    "go": _go,
    "java": _java,
    "csharp": _csharp,
    "c++": _cpp,
}

#: Languages this module can drive. Python is graded by the older harness.
DRIVER_LANGUAGES = frozenset(_BUILDERS)


def build_program(language: str, submitted_code: str, method_name: str, sig: Signature) -> str:
    """The complete program to run: the submission plus a driver for it."""
    builder = _BUILDERS.get(language)
    if builder is None:
        raise DriverError(f"Tandem has no {language} driver")
    return builder(submitted_code, method_name, sig)
