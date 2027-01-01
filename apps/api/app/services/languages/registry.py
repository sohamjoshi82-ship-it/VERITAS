"""Language registry: single source of truth for supported runtimes.

Adding a new language means adding one :class:`LanguageSpec` here — nothing in
the routers, schemas or execution adapter needs to change. Availability is
detected from the Docker daemon at runtime so a runtime is only ever advertised
once its execution image is actually present and usable.
"""

from __future__ import annotations

import functools
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import docker
from docker.errors import DockerException

SQL_LANGUAGE_ID = "sql"


@dataclass(frozen=True)
class LanguageSpec:
    """Everything the execution layer needs to compile/run one language.

    ``run_argv`` / ``compile_argv`` are argv templates; the ``{file}`` token is
    replaced with the absolute path of the materialised source file inside the
    sandbox container.
    """

    id: str
    label: str
    monaco_id: str
    extension: str
    kind: str  # "interpreted" | "compiled" | "sql"
    docker_image: str
    filename: str
    run_argv: Tuple[str, ...]
    compile_argv: Optional[Tuple[str, ...]] = None
    starter_code: str = ""
    memory_limit: str = "256m"
    cpu_quota: int = 50_000
    pids_limit: int = 64
    timeout_seconds: Optional[int] = None
    tmpfs_size: str = "64m"
    requires_exec_tmpfs: bool = False
    env: Tuple[str, ...] = ()
    notes: str = ""

    @property
    def is_sql(self) -> bool:
        return self.kind == "sql"

    @property
    def requires_compilation(self) -> bool:
        return self.compile_argv is not None


_PYTHON_STARTER = '''# Read input from stdin and print your answer to stdout.
import sys


def solve() -> None:
    data = sys.stdin.read().split()
    # TODO: implement your solution
    print(data)


if __name__ == "__main__":
    solve()
'''

_C_STARTER = '''#include <stdio.h>

int main(void) {
    /* TODO: implement your solution */
    return 0;
}
'''

_CPP_STARTER = '''#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    // TODO: implement your solution
    return 0;
}
'''

_JAVA_STARTER = '''import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        // TODO: implement your solution
    }
}
'''

_JS_STARTER = '''// Read input from stdin and print your answer to stdout.
const fs = require("fs");

function main() {
  const input = fs.readFileSync(0, "utf8").trim();
  // TODO: implement your solution
  console.log(input);
}

main();
'''

_TS_STARTER = '''// Read input from stdin and print your answer to stdout.
import * as fs from "fs";

function main(): void {
  const input = fs.readFileSync(0, "utf8").trim();
  // TODO: implement your solution
  console.log(input);
}

main();
'''

_CS_STARTER = '''using System;

public class Program
{
    public static void Main()
    {
        // TODO: implement your solution
    }
}
'''

_GO_STARTER = '''package main

import (
    "bufio"
    "fmt"
    "os"
)

func main() {
    reader := bufio.NewReader(os.Stdin)
    _ = reader
    // TODO: implement your solution
    fmt.Println()
}
'''

_PHP_STARTER = '''<?php
// Read input from stdin and print your answer to stdout.
$input = trim(stream_get_contents(STDIN));
// TODO: implement your solution
echo $input, PHP_EOL;
'''

_KOTLIN_STARTER = '''import java.util.*

fun main() {
    val sc = Scanner(System.`in`)
    // TODO: implement your solution
}
'''

_SQL_STARTER = '''-- Write a single read-only query (SELECT / WITH ... SELECT).
-- Mutating statements (INSERT/UPDATE/DELETE/DDL) are rejected.
SELECT * FROM your_table;
'''


LANGUAGES: Dict[str, LanguageSpec] = {
    "python": LanguageSpec(
        id="python",
        label="Python",
        monaco_id="python",
        extension=".py",
        kind="interpreted",
        docker_image="python:3.11-slim",
        filename="main.py",
        run_argv=("python", "{file}"),
        starter_code=_PYTHON_STARTER,
        memory_limit="128m",
        pids_limit=32,
        tmpfs_size="16m",
    ),
    "c": LanguageSpec(
        id="c",
        label="C",
        monaco_id="c",
        extension=".c",
        kind="compiled",
        docker_image="gcc:13",
        filename="main.c",
        compile_argv=("gcc", "-O2", "-std=c11", "-o", "/tmp/prog", "{file}", "-lm"),
        run_argv=("/tmp/prog",),
        starter_code=_C_STARTER,
        memory_limit="256m",
        tmpfs_size="256m",
        requires_exec_tmpfs=True,
    ),
    "cpp": LanguageSpec(
        id="cpp",
        label="C++",
        monaco_id="cpp",
        extension=".cpp",
        kind="compiled",
        docker_image="gcc:13",
        filename="main.cpp",
        compile_argv=("g++", "-O2", "-std=c++17", "-o", "/tmp/prog", "{file}"),
        run_argv=("/tmp/prog",),
        starter_code=_CPP_STARTER,
        memory_limit="256m",
        tmpfs_size="256m",
        requires_exec_tmpfs=True,
    ),
    "java": LanguageSpec(
        id="java",
        label="Java",
        monaco_id="java",
        extension=".java",
        kind="compiled",
        docker_image="eclipse-temurin:21-jdk",
        filename="Main.java",
        compile_argv=("javac", "-d", "/tmp", "{file}"),
        run_argv=("java", "-XX:+UseSerialGC", "-Xss64m", "-cp", "/tmp", "Main"),
        starter_code=_JAVA_STARTER,
        memory_limit="512m",
        tmpfs_size="256m",
        requires_exec_tmpfs=True,
        notes="The public class must be named Main.",
    ),
    "javascript": LanguageSpec(
        id="javascript",
        label="JavaScript",
        monaco_id="javascript",
        extension=".js",
        kind="interpreted",
        docker_image="node:22-alpine",
        filename="main.js",
        run_argv=("node", "{file}"),
        starter_code=_JS_STARTER,
        memory_limit="256m",
        tmpfs_size="32m",
    ),
    "typescript": LanguageSpec(
        id="typescript",
        label="TypeScript",
        monaco_id="typescript",
        extension=".ts",
        kind="interpreted",
        docker_image="node:22-alpine",
        filename="main.ts",
        # Native type-stripping keeps execution offline (no npm install at run time).
        run_argv=("node", "--experimental-strip-types", "{file}"),
        starter_code=_TS_STARTER,
        memory_limit="256m",
        tmpfs_size="32m",
        notes="Type-stripping only: use 'erasable' TypeScript (no enums/namespaces).",
    ),
    "csharp": LanguageSpec(
        id="csharp",
        label="C#",
        monaco_id="csharp",
        extension=".cs",
        kind="compiled",
        docker_image="mono:6.12",
        filename="Program.cs",
        compile_argv=("mcs", "-out:/tmp/prog.exe", "{file}"),
        run_argv=("mono", "/tmp/prog.exe"),
        starter_code=_CS_STARTER,
        memory_limit="512m",
        tmpfs_size="256m",
        requires_exec_tmpfs=True,
    ),
    "go": LanguageSpec(
        id="go",
        label="Go",
        monaco_id="go",
        extension=".go",
        kind="compiled",
        docker_image="golang:1.22-alpine",
        filename="main.go",
        compile_argv=("go", "build", "-o", "/tmp/prog", "{file}"),
        run_argv=("/tmp/prog",),
        starter_code=_GO_STARTER,
        memory_limit="512m",
        # A cold GOPATH has no cached standard library, so the first build must
        # compile it from source (~30s). Budget generously; the run itself is fast.
        timeout_seconds=60,
        tmpfs_size="512m",
        requires_exec_tmpfs=True,
        env=("GOCACHE=/tmp/.gocache", "GOPATH=/tmp/.gopath", "GOFLAGS=-mod=mod", "HOME=/tmp"),
    ),
    "php": LanguageSpec(
        id="php",
        label="PHP",
        monaco_id="php",
        extension=".php",
        kind="interpreted",
        docker_image="php:8.3-cli-alpine",
        filename="main.php",
        run_argv=("php", "{file}"),
        starter_code=_PHP_STARTER,
        memory_limit="256m",
        tmpfs_size="32m",
    ),
    "kotlin": LanguageSpec(
        id="kotlin",
        label="Kotlin",
        monaco_id="kotlin",
        extension=".kt",
        kind="compiled",
        docker_image="zenika/kotlin:latest",
        filename="main.kt",
        compile_argv=("kotlinc", "{file}", "-include-runtime", "-d", "/tmp/prog.jar"),
        run_argv=("java", "-jar", "/tmp/prog.jar"),
        starter_code=_KOTLIN_STARTER,
        memory_limit="1024m",
        pids_limit=128,
        # kotlinc has no warm cache in a fresh container (~20-25s per compile).
        timeout_seconds=60,
        tmpfs_size="512m",
        requires_exec_tmpfs=True,
        notes="Kotlin compilation is slow and memory heavy.",
    ),
    SQL_LANGUAGE_ID: LanguageSpec(
        id=SQL_LANGUAGE_ID,
        label="SQL",
        monaco_id="sql",
        extension=".sql",
        kind="sql",
        docker_image="python:3.11-slim",
        filename="query.sql",
        run_argv=(),
        starter_code=_SQL_STARTER,
        memory_limit="256m",
        pids_limit=32,
        tmpfs_size="16m",
        notes="Executed read-only against an isolated, throwaway SQLite database.",
    ),
}

LANGUAGE_IDS: Tuple[str, ...] = tuple(LANGUAGES.keys())

# Human-readable ordering used by the catalog / dropdowns.
CATALOG_ORDER: Tuple[str, ...] = (
    "python",
    "c",
    "cpp",
    "java",
    "javascript",
    "typescript",
    "csharp",
    "go",
    "php",
    "kotlin",
    SQL_LANGUAGE_ID,
)
_CATALOG_ORDER = CATALOG_ORDER


def get_language(language_id: str) -> LanguageSpec:
    """Return the spec for ``language_id`` or raise ``KeyError`` for unknown ids."""
    spec = LANGUAGES.get((language_id or "").strip().lower())
    if spec is None:
        raise KeyError(language_id)
    return spec


def language_starter_code(language_id: str) -> str:
    try:
        return get_language(language_id).starter_code
    except KeyError:
        return ""


@functools.lru_cache(maxsize=1)
def _local_image_tags() -> frozenset:
    """Tags present in the local Docker daemon (cached for the process lifetime)."""
    try:
        client = docker.from_env()
        client.ping()
        tags = set()
        for image in client.images.list():
            for tag in image.tags or []:
                tags.add(tag)
        return frozenset(tags)
    except DockerException:
        return frozenset()


def image_available(spec: LanguageSpec) -> bool:
    """True when the runtime's image is present locally and usable right now.

    Deliberately does **not** pull: a language is only advertised once its
    runtime has actually been provisioned, so unsupported runtimes are never
    shown to students as available.
    """
    tags = _local_image_tags()
    if not tags:
        return False
    return spec.docker_image in tags


def available_language_ids() -> List[str]:
    """Catalog-ordered ids whose execution runtime is currently available."""
    return [lid for lid in _CATALOG_ORDER if image_available(LANGUAGES[lid])]


def language_catalog() -> List[Dict[str, object]]:
    """Public metadata for every *available* language (no internal image names)."""
    catalog: List[Dict[str, object]] = []
    for lid in _CATALOG_ORDER:
        spec = LANGUAGES[lid]
        if not image_available(spec):
            continue
        catalog.append(
            {
                "id": spec.id,
                "label": spec.label,
                "monaco_id": spec.monaco_id,
                "extension": spec.extension,
                "kind": spec.kind,
                "starter_code": spec.starter_code,
                "notes": spec.notes,
            }
        )
    return catalog


def clear_availability_cache() -> None:
    """Reset the cached Docker image tag list (used by tests)."""
    _local_image_tags.cache_clear()
