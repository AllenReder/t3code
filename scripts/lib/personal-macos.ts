import * as NodeSqlite from "node:sqlite";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export const appName = "T3 Code (Beta).app";
export const executable = "Contents/MacOS/T3 Code (Beta)";
export const officialRequirement =
  'anchor apple generic and certificate leaf[subject.OU] = "ARK85ZXQ4Z" and identifier "com.t3tools.t3code"';

export class PersonalUpdateError extends Schema.TaggedError<PersonalUpdateError>()(
  "PersonalUpdateError",
  {
    message: Schema.String,
  },
) {}

export const run = Effect.fn("personal.run")(function* (
  command: string,
  args: readonly string[],
  options: ChildProcess.CommandOptions = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(command, args, { stderr: "inherit", ...options }),
  );
  const [output, status] = yield* Effect.all(
    [Stream.mkString(Stream.decodeText(child.stdout)), child.exitCode],
    { concurrency: "unbounded" },
  );
  if (status !== 0) {
    return yield* new PersonalUpdateError({
      message: `${command} exited with ${status}. ${output.trim()}`,
    });
  }
  return output.trimEnd();
}, Effect.scoped);

export const fail = (message: string) => new PersonalUpdateError({ message });

// SQLite releases the exclusive lock even when macOS terminates the installer.
export const lockDirectory = Effect.fn("personal.lockDirectory")(function* (directory: string) {
  const path = yield* Path.Path;
  const lock = yield* Effect.acquireRelease(
    Effect.try({
      try: () => new NodeSqlite.DatabaseSync(path.join(directory, ".personal-lock.sqlite")),
      catch: (cause) =>
        fail(`Could not open the personal build lock in ${directory}. ${String(cause)}`),
    }),
    (db) => Effect.sync(() => db.close()),
  );
  yield* Effect.try({
    try: () => lock.exec("BEGIN EXCLUSIVE"),
    catch: () =>
      fail(`Cannot acquire the personal build lock in ${directory}. Check for another update.`),
  });
});

export const appIsRunning = Effect.fn("personal.appIsRunning")(function* (app: string) {
  const running = yield* run("/bin/ps", ["-axo", "comm="]);
  return running.includes(app + "/Contents/MacOS/");
});

export const officialBackup = (version: string) => `official-${version}.backup`;
export const appStamp = "Contents/Resources/personal-build";
export const webStamp = ".personal-build";
export const matchesBuild = Effect.fn("personal.matchesBuild")(function* (
  directory: string,
  stamp: string,
  expected: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.readFileString(path.join(directory, stamp)).pipe(
    Effect.map((text) => text === expected),
    Effect.catchIf(
      (e) => e.reason._tag === "NotFound",
      () => Effect.succeed(false),
    ),
  );
});

export const appVersion = (app: string) =>
  run("/usr/bin/plutil", [
    "-extract",
    "CFBundleShortVersionString",
    "raw",
    app + "/Contents/Info.plist",
  ]);
export const personalRequirement = (identity: string) =>
  `identifier "com.t3tools.t3code" and certificate leaf = H"${identity}"`;

export const verifyApp = Effect.fn("personal.verifyApp")(function* (
  app: string,
  requirement: string,
  expected?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.lstat(app)).type !== "Directory")
    return yield* fail(`Expected a real app directory at ${app}.`);
  yield* run("/usr/bin/codesign", ["--verify", "--deep", "--strict", `-R=${requirement}`, app]);
  const version = yield* appVersion(app);
  if (!/^\d+\.\d+\.\d+$/.test(version) || (expected && version !== expected)) {
    return yield* fail(`Expected stable T3 Code ${expected ?? ""} but found ${version} at ${app}.`);
  }
  return version;
});

export const copy = (from: string, to: string) => run("/usr/bin/ditto", [from, to]);

// Both directories are on the destination volume. Even a crash during rename leaves a complete app.
const exchange = (a: string, b: string) =>
  run("/usr/bin/swift", [
    "-e",
    `
import Darwin
let paths = CommandLine.arguments
if renamex_np(paths[1], paths[2], UInt32(RENAME_SWAP)) != 0 {
  perror("renamex_np")
  exit(1)
}
`,
    a,
    b,
  ]);

export const replaceDirectory = Effect.fn("personal.replaceDirectory")(function* (
  next: string,
  active: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(active);
  if (exists && (yield* fs.lstat(active)).type !== "Directory")
    return yield* fail(`Unexpected target: ${active}`);
  yield* Effect.acquireRelease(
    exists ? exchange(next, active) : fs.rename(next, active),
    (_, exit) =>
      Exit.isFailure(exit)
        ? (exists ? exchange(active, next) : fs.rename(active, next)).pipe(Effect.orDie)
        : Effect.void,
  );
});
