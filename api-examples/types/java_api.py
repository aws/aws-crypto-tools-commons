#!/usr/bin/env python3
"""List every native Java API that the types page shows, with every option of each, and write java-api.json.

  java_api.py --java-repo <aws-crypto-tools-java checkout>

It runs the checkout's `./gradlew apiSurface`, which writes <library>/build/api-examples/surface.json and
classpath.txt for each library, like mpl. surface.json lists each keyring, CMM, client and public
structure, like EncryptionContext, and each public way to build one. The APIs are:
  - each one with a builder. Its options are the builder's setters.
  - each one with no builder. Its option is the parameter of its one-parameter constructor or factory,
    like DefaultCryptographicMaterialsManager.create(Keyring).
  - each structure with no builder. Its options are its one-parameter factories, like fromMap(Map), and
    its withers, like with(key, value), called on a factory that takes nothing, like empty().

compile_java_types.py reads java-api.json. So a new keyring or setter shows on the page after these two
scripts run again.
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "java-api.json"
SMITHY = json.loads((HERE.parent / "smithy-names.json").read_text())["libraries"]
# surface.json's group for public classes that callers build and pass around, like EncryptionContext.
STRUCTURES = "Structures"


def short(type_name):
    """java.util.Collection<java.lang.String> -> Collection<String>, a.b.Outer.Builder -> Outer.Builder."""
    return re.sub(r"\b(?:[a-z_]\w*\.)+(?=[A-Z])", "", type_name)


def neutral_id(lib, java_id):
    """The id every language shares for an API. The Java class names spell out what the Smithy names shorten:
    default-cryptographic-materials-manager is default-cmm, and aws-kms-hierarchical-keyring is
    hierarchical-keyring."""
    known = SMITHY.get(lib, {})
    found = java_id.replace("cryptographic-materials-manager", "cmm")
    if found not in known and found.startswith("aws-kms-") and found[len("aws-kms-"):] in known:
        found = found[len("aws-kms-"):]
    return found


def member(lib, api_id, name):
    """The Smithy member for a Java option name, matched without case, like underlyingCmm to underlyingCMM."""
    names = SMITHY.get(lib, {}).get(api_id, {"aliases": {}, "members": []})
    name = names["aliases"].get(name, name)
    return next((m for m in names["members"] if m.lower() == name.lower()), name)


def lower_first(name):
    return name[:1].lower() + name[1:]


def options_of(lib, api_id, ways, group=None):
    """Each option of an API, from its surface.json ways."""
    setters = [w for w in ways if w["kind"] == "setter"]
    builder = any(w["kind"] == "constructor" and w["id"] == "builder" for w in ways)
    found = []
    for w in setters:
        found.append({"name": w["option"], "setter": w["id"], "ctor": None, "parameters": w["parameters"]})
    if not builder:
        for w in ways:
            if w["kind"] == "constructor" and len(w["parameters"]) == 1 and len(w["parameters"][0]) == 1:
                # A structure has many factories, so each is named after itself, like fromMap.
                # Another API's one parameter is named after its type, like keyring for create(Keyring).
                if group == STRUCTURES:
                    name = w["id"]
                else:
                    name = lower_first(short(w["parameters"][0][0]).split(".")[-1].split("<")[0])
                found.append({"name": name, "setter": None, "ctor": w["id"], "parameters": w["parameters"]})
    for opt in found:
        opt["key"] = f"{lib}|{api_id}|{member(lib, api_id, opt['name'])}"
        opt["takes"] = " | ".join(", ".join(short(t) for t in p) for p in opt["parameters"])
    return found


def start_of(api):
    """The call that a setter goes on: builder(), or for a structure with no builder, a factory that takes
    nothing, like EncryptionContext.empty() for its with(key, value)."""
    no_args = [w["id"] for w in api["ways"] if w["kind"] == "constructor" and not w["parameters"]]
    if "builder" in no_args:
        return "builder()"
    if api["group"] == STRUCTURES and no_args:
        return f"{no_args[0]}()"
    return None


def apis_of(surface):
    lib, out = surface["library"], []
    for api in surface["apis"]:
        api_id = neutral_id(lib, api["id"])
        simple = api["type"].split(".")[-1]
        start = start_of(api)
        options = options_of(lib, api_id, api["ways"], api["group"])
        if not start:
            # A setter needs something to call it on.
            options = [o for o in options if o["ctor"]]
        out.append({"lib": lib, "id": api_id, "java_id": api["id"], "type": api["type"], "group": api["group"],
                    "name": api["name"], "start": f"{api['type']}.{start}" if start else api["type"],
                    # The page puts each option's code after this, so a structure's setter code starts
                    # with its factory, like .empty().with(k, v).
                    "shown": f"{simple}.builder()" if start == "builder()" else simple, "options": options,
                    "values": api.get("values", [])})
    return [a for a in out if a["options"] or a["values"]]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--java-repo", required=True)
    args = parser.parse_args()
    repo = Path(args.java_repo).resolve()
    # A commit from before build-logic had the apiSurface task has no API to read.
    if (repo / "build-logic" / "src" / "main" / "kotlin" / "crypto-tools.api-surface.gradle.kts").exists():
        subprocess.run(["./gradlew", "-q", "apiSurface"], cwd=repo, check=True)
    else:
        print("this commit has no apiSurface task, so it has no APIs to read")
    commit = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True, text=True,
                            check=True).stdout.strip()
    apis, libraries = [], []
    for path in sorted(repo.glob("*/build/api-examples/surface.json")):
        surface = json.loads(path.read_text())
        libraries.append(surface["library"])
        apis += apis_of(surface)
    OUT.write_text(json.dumps({"generated_by": "api-examples/types/java_api.py", "java_commit": commit,
                               "libraries": libraries, "apis": apis}, indent=1) + "\n")
    print(f"{len(apis)} APIs, {sum(len(a['options']) for a in apis)} options at {commit[:7]}")


if __name__ == "__main__":
    main()
