#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty, fromLenientJson } from "@t3tools/shared/schemaJson";
import { resolveSymlinkTarget } from "@t3tools/shared/symlink";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { isServerOwnershipHeld } from "../apps/server/src/serverOwnership.ts";
import { buildPersonal, copyOfficial, previewPersonal } from "./lib/personal-build.ts";
import {
  appName,
  appIsRunning,
  copy,
  fail,
  lockDirectory,
  matchesBuild,
  appStamp,
  webStamp,
  officialBackup,
  officialRequirement,
  personalRequirement,
  replaceDirectory,
  verifyApp,
} from "./lib/personal-macos.ts";

type Build = Effect.Success<ReturnType<typeof buildPersonal>>;
type Request =
  | { action: "install" | "restore" }
  | { action: "update"; force: boolean; preview: boolean };
const Receipt = Schema.Struct({
  identity: Schema.String.check(Schema.isPattern(/^[A-F0-9]{40}$/)),
  originalFrontend: Schema.optionalKey(Schema.Unknown),
});
type Receipt = typeof Receipt.Type;
const decodeReceipt = Schema.decodeEffect(Schema.fromJsonString(Receipt));
const isDirectorySource = Schema.is(Schema.Struct({ directory: Schema.String }));
const isPersonalFrontend = (source: unknown, directory: string) =>
  isDirectorySource(source) && source.directory === directory;
const decodeSettings = Schema.decodeEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const encode = Schema.encodeEffect(fromJsonStringPretty(Schema.Unknown));

export const personalLocations = Effect.fn("personal.locations")(function* (
  applications: string,
  home: string,
) {
  const path = yield* Path.Path;
  const support = path.join(home, "Library/Application Support");
  const store = path.join(support, "T3 Code Personal");
  const userdata = path.join(home, ".t3/userdata");
  return {
    applications,
    store,
    userdata,
    installed: path.join(applications, appName),
    profile: path.join(support, "t3code-v2"),
    settings: path.join(userdata, "desktop-settings.json"),
    receipt: path.join(store, "installed.json"),
    frontend: path.join(store, "frontend"),
  };
});
type Locations = Effect.Success<ReturnType<typeof personalLocations>>;

const requireIdle = Effect.fn("personal.requireIdle")(function* (
  locations: Locations,
  action: Request["action"],
) {
  const path = yield* Path.Path;
  if (
    (yield* appIsRunning(locations.installed)) ||
    isServerOwnershipHeld(path.join(locations.userdata, "server-runtime.json"))
  ) {
    return yield* fail(
      `Quit T3 Code and stop any local server using this profile, then run vp run personal:${action} from macOS Terminal. No processes were stopped.`,
    );
  }
});

const backup = Effect.fn("personal.backup")(function* (locations: Locations, version: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const snapshot = yield* fs.makeTempDirectory({
    directory: locations.store,
    prefix: `backup-${version}-`,
  });
  yield* Console.log(`Saving the pre-switch user data and Electron profile in ${snapshot}`);
  for (const directory of [locations.userdata, locations.profile]) {
    if (!(yield* fs.exists(directory))) continue;
    if ((yield* fs.lstat(directory)).type !== "Directory")
      return yield* fail(`Expected a real directory at ${directory}.`);
    yield* copy(directory, path.join(snapshot, path.basename(directory)));
  }
  yield* fs.writeFileString(path.join(snapshot, "complete"), version);
});

const readText = Effect.fn("personal.readText")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  // readFileString strips the UTF-8 BOM, which must survive a rollback.
  return yield* fs.readFile(file).pipe(
    Effect.map((bytes) => Buffer.from(bytes).toString("utf8")),
    Effect.catchIf(
      (e) => e.reason._tag === "NotFound",
      () => Effect.undefined,
    ),
  );
});

export const prepareFrontend = Effect.fn("personal.prepareFrontend")(function* (settings: string) {
  const fs = yield* FileSystem.FileSystem;
  const filePath = yield* resolveSymlinkTarget(settings);
  const text = yield* readText(filePath);
  const values = text === undefined ? {} : yield* decodeSettings(text);
  const select = Effect.fn("personal.selectFrontend")(function* (selection: unknown) {
    const next = { ...values };
    if (selection === undefined) delete next.customFrontend;
    else next.customFrontend = selection;
    const contents = yield* encode(next);
    yield* Effect.acquireRelease(
      writeFileStringAtomically({
        filePath,
        contents,
        beforeRename: Effect.gen(function* () {
          if ((yield* readText(filePath)) !== text)
            return yield* fail("Desktop settings changed during the switch.");
        }),
      }),
      (_, exit) =>
        Effect.gen(function* () {
          if (Exit.isSuccess(exit) || (yield* readText(filePath)) !== contents) return;
          if (text === undefined) yield* fs.remove(filePath);
          else yield* writeFileStringAtomically({ filePath, contents: text });
        }).pipe(Effect.orDie),
    );
  });
  return { original: values.customFrontend, select };
});

// The recovery record is durable before the first switch. The signed app itself identifies the
// release to restore even if the process stopped halfway through a later upgrade.
const restore = Effect.fn("personal.restore")(function* (locations: Locations, active: Receipt) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { installed, store, applications, settings, receipt } = locations;
  yield* requireIdle(locations, "restore");
  const prefs = yield* prepareFrontend(settings);
  const isOfficial = !(yield* fs.exists(path.join(installed, appStamp)));
  let nextApp: string | undefined;
  if (isOfficial) {
    yield* verifyApp(installed, officialRequirement);
  } else {
    const version = yield* verifyApp(installed, personalRequirement(active.identity));
    const scratch = yield* fs.makeTempDirectoryScoped({
      directory: applications,
      prefix: ".t3-personal-",
    });
    nextApp = path.join(scratch, appName);
    yield* copy(path.join(store, officialBackup(version)), nextApp);
    yield* verifyApp(nextApp, officialRequirement, version);
  }
  yield* requireIdle(locations, "restore");
  yield* Effect.gen(function* () {
    if (nextApp) yield* replaceDirectory(nextApp, installed);
    if (isPersonalFrontend(prefs.original, locations.frontend))
      yield* prefs.select(active.originalFrontend);
    yield* fs.remove(receipt);
  }).pipe(Effect.scoped, Effect.uninterruptible);
  yield* Console.log("Official T3 Code restored. User data kept.");
});

const deploy = Effect.fn("personal.deploy")(function* (
  locations: Locations,
  build: Build,
  active: Receipt | undefined,
  force: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { installed, applications, store, frontend, settings, receipt } = locations;
  const { version } = build.release;
  const action = active ? "update" : "install";
  const currentVersion = active
    ? yield* verifyApp(installed, personalRequirement(active.identity))
    : yield* verifyApp(installed, officialRequirement, version);
  if (compareSemverVersions(currentVersion, version) > 0)
    return yield* fail("Refusing to downgrade the installed database.");
  const changeApp = !active || force || !(yield* matchesBuild(installed, appStamp, build.desktop));
  const changeWeb =
    !active ||
    force ||
    !(yield* matchesBuild(frontend, webStamp, build.web)) ||
    !(yield* fs.exists(path.join(frontend, "index.html")));
  if (!changeApp && !changeWeb) return yield* Console.log("Installed personal app is up to date.");

  const work = yield* fs.makeTempDirectoryScoped({ directory: store, prefix: ".stage-" });
  const nextWeb = path.join(work, "frontend");
  if (changeWeb) {
    yield* copy(build.frontend, nextWeb);
    yield* fs.access(path.join(nextWeb, "index.html"));
  }
  let nextApp: string | undefined;
  if (changeApp) {
    yield* requireIdle(locations, action);
    const staging = yield* fs.makeTempDirectoryScoped({
      directory: applications,
      prefix: ".t3-personal-",
    });
    nextApp = path.join(staging, appName);
    const official = path.join(store, officialBackup(version));
    if (!(yield* fs.exists(official))) {
      const saved = active
        ? yield* copyOfficial(build.release, build.output, work, installed)
        : path.join(work, "stock");
      if (!active) yield* copy(installed, saved);
      yield* verifyApp(saved, officialRequirement, version);
      yield* fs.rename(saved, official);
    } else yield* verifyApp(official, officialRequirement, version);
    yield* copy(build.app, nextApp);
    yield* verifyApp(nextApp, personalRequirement(build.identity), version);
    if (!active || version !== currentVersion) yield* backup(locations, currentVersion);
    yield* requireIdle(locations, action);
  }
  const prefs = yield* prepareFrontend(settings);
  yield* Effect.gen(function* () {
    if (!active) {
      const record = {
        identity: build.identity,
        originalFrontend: prefs.original,
      } satisfies Receipt;
      yield* Effect.acquireRelease(
        writeFileStringAtomically({ filePath: receipt, contents: yield* encode(record) }),
        (_, exit) => (Exit.isFailure(exit) ? fs.remove(receipt).pipe(Effect.orDie) : Effect.void),
      );
    }
    if (changeWeb) yield* replaceDirectory(nextWeb, frontend);
    if (!active) yield* prefs.select({ directory: frontend });
    if (nextApp) yield* replaceDirectory(nextApp, installed);
  }).pipe(Effect.scoped, Effect.uninterruptible);
  if (active && !isPersonalFrontend(prefs.original, frontend)) {
    yield* Console.log(
      `Another frontend is selected. To use this build, choose View → Use Custom Frontend… → ${frontend}`,
    );
  }
  yield* Console.log(
    changeApp
      ? "Personal T3 Code installed. You can reopen the app."
      : "Personal frontend updated. No app restart needed.",
  );
});

export const runPersonal = Effect.fn("personal.runCommand")(function* (
  request: Request,
  locations: Locations,
) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* HostProcess.Platform) !== "darwin")
    return yield* fail("These commands require macOS.");
  const updating = request.action === "update";
  const force = updating && request.force;
  if (updating && request.preview) return yield* buildPersonal(force, locations);
  if (updating && !(yield* fs.exists(locations.receipt))) {
    yield* buildPersonal(force, locations);
    return yield* Console.log(
      "Build only. Run vp run personal:install to switch from the official app.",
    );
  }
  yield* fs.makeDirectory(locations.store, { recursive: true, mode: 0o700 });
  if ((yield* fs.realPath(locations.store)) !== locations.store)
    return yield* fail("Expected a private installation directory, not a symlink.");
  yield* fs.chmod(locations.store, 0o700);
  yield* lockDirectory(locations.store);
  const active = (yield* fs.exists(locations.receipt))
    ? yield* decodeReceipt(yield* fs.readFileString(locations.receipt))
    : undefined;
  if (request.action === "install") {
    if (active)
      return yield* fail("Already installed. Run vp run personal:update or personal:restore.");
    yield* requireIdle(locations, "install");
  } else if (!active) return yield* fail("No personal installation to update or restore.");
  else if (request.action === "restore") return yield* restore(locations, active);
  const build = yield* buildPersonal(force, locations, active?.identity);
  return yield* deploy(locations, build, active, force);
}, Effect.scoped);

const command = Effect.fn("personal.command")(function* (request: Request) {
  const home = yield* HostProcess.HomeDirectory;
  const locations = yield* personalLocations("/Applications", home);
  const configuredHome = (yield* HostProcess.Environment).T3CODE_HOME?.trim();
  const path = yield* Path.Path;
  if (
    !(request.action === "update" && request.preview) &&
    configuredHome &&
    configuredHome !== "~/.t3" &&
    path.resolve(configuredHome) !== path.join(home, ".t3")
  ) {
    return yield* fail(
      "Personal installation manages the default ~/.t3 profile only. Check T3CODE_HOME before switching.",
    );
  }
  const preview = yield* runPersonal(request, locations);
  if (preview) yield* previewPersonal(preview);
});

if (import.meta.main) {
  Command.run(
    Command.make("personal").pipe(
      Command.withSubcommands([
        Command.make("install", {}, () => command({ action: "install" })).pipe(
          Command.withDescription("Back up and switch the closed official macOS app to personal."),
        ),
        Command.make(
          "update",
          {
            preview: Flag.Boolean("preview").pipe(
              Flag.withDefault(false),
              Flag.withDescription("Run a disposable preview without updating the installed app."),
            ),
            force: Flag.Boolean("force").pipe(
              Flag.withDefault(false),
              Flag.withDescription("Rebuild both desktop and web."),
            ),
          },
          (options) => command({ action: "update", ...options }),
        ),
        Command.make("restore", {}, () => command({ action: "restore" })).pipe(
          Command.withDescription(
            "Restore the matching official release and undo the personal frontend selection.",
          ),
        ),
      ]),
    ),
    { version: "1.0.0" },
  ).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
