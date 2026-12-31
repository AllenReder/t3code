import * as Asar from "@electron/asar";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const desktop = "apps/desktop/dist-electron";
const entries = [`${desktop}/main.cjs`, `${desktop}/preload.cjs`];
const manifest = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, t3codeCommitHash: Schema.String }),
);

class PersonalAsarError extends Schema.TaggedError<PersonalAsarError>()("PersonalAsarError", {
  message: Schema.String,
}) {}

function glob(paths: string[]) {
  return paths.length > 1 ? `{${paths.join(",")}}` : (paths[0] ?? "");
}

export const repackPersonalAsar = Effect.fn("repackPersonalAsar")(function* (input: {
  readonly resources: string;
  readonly desktopDist: string;
  readonly scratch: string;
  readonly version: string;
  readonly commit: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const archive = path.join(input.resources, "app.asar");
  const source = path.join(input.scratch, "extracted");
  const staged = path.join(input.scratch, "personal.asar");
  const fail = (cause: unknown) => new PersonalAsarError({ message: String(cause) });

  const pkg = yield* Effect.try({
    try: () => Asar.extractFile(archive, "package.json").toString(),
    catch: fail,
  }).pipe(Effect.flatMap(Schema.decodeEffect(manifest)));
  if (
    pkg.version !== input.version ||
    !/^[a-f0-9]{12,40}$/.test(pkg.t3codeCommitHash) ||
    !input.commit.startsWith(pkg.t3codeCommitHash)
  ) {
    return yield* new PersonalAsarError({
      message: `Expected T3 Code ${input.version} at ${input.commit}, got ${pkg.version} at ${pkg.t3codeCommitHash}`,
    });
  }

  const files = yield* Effect.try({
    try: () => {
      for (const entry of entries) {
        if (!("offset" in Asar.statFile(archive, entry, false)))
          throw new Error(`Missing packed ${entry}`);
      }
      Asar.extractAll(archive, source);
      return Asar.listPackage(archive, { isPack: false }).map((name) => name.slice(1));
    },
    catch: fail,
  });

  for (const entry of entries) {
    const bundle = yield* fs.readFileString(path.join(input.desktopDist, path.basename(entry)));
    for (const [, file] of bundle.matchAll(/(?:require|import)\(["'](\.\/[^"']+\.cjs)["']\)/g)) {
      if (file && !(yield* fs.exists(path.join(source, desktop, file)))) {
        return yield* new PersonalAsarError({
          message: `Missing desktop chunk ${file} for ${entry}`,
        });
      }
    }
    yield* fs.writeFileString(path.join(source, entry), bundle);
  }

  const header = yield* Effect.tryPromise({
    try: async () => {
      // asar matches directory patterns against relative paths, file patterns against absolute ones.
      const dirs = new Set<string>();
      const unpack: string[] = [];
      for (const name of files) {
        const item = Asar.statFile(archive, name, false);
        if (!item.unpacked) continue;
        if ("files" in item) dirs.add(name);
        else if (!dirs.has(path.dirname(name))) unpack.push(path.join(source, name));
      }
      await Asar.createPackageFromFiles(
        source,
        staged,
        files.map((f) => path.join(source, f)),
        {},
        { unpack: glob(unpack), unpackDir: glob([...dirs]) },
      );
      for (const name of files) {
        const before = Asar.statFile(archive, name, false);
        const after = Asar.statFile(staged, name, false);
        if (
          !!before.unpacked !== !!after.unpacked ||
          ("offset" in before &&
            (!("offset" in after) ||
              before.executable !== after.executable ||
              (!entries.includes(name) && before.integrity.hash !== after.integrity.hash)))
        ) {
          throw new Error(`Unexpected change in ${name}`);
        }
      }
      return Asar.getRawHeader(staged).headerString;
    },
    catch: fail,
  });
  Asar.uncache(archive);
  Asar.uncache(staged);
  // Leave the original unpacked directory intact, including signed native binaries and permissions.
  yield* fs.rename(staged, archive);
  return yield* digest.digestHex(Digest.sha256, Buffer.from(header));
}, Effect.provide(Digest.layerWebCrypto));
