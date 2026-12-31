import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import Plist from "plist";

import { repackPersonalAsar } from "./personal-asar.ts";

import {
  appName,
  appVersion,
  appStamp,
  webStamp,
  appIsRunning,
  copy,
  executable,
  fail,
  lockDirectory,
  matchesBuild,
  officialRequirement,
  officialBackup,
  personalRequirement,
  PersonalUpdateError,
  replaceDirectory,
  run,
  verifyApp,
} from "./personal-macos.ts";

const signingIdentity = Effect.fn("personal.signingIdentity")(function* () {
  const name = yield* Config.String("T3CODE_PERSONAL_SIGN_IDENTITY").pipe(
    Config.withDefault("AllenReder Development"),
  );
  const identities = yield* run("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]);
  const matches = [...identities.matchAll(/^\s*\d+\) ([A-F0-9]{40}) "(.+)"$/gm)].filter(
    ([, hash, label]) => hash === name || label === name,
  );
  const identity = matches[0]?.[1];
  if (matches.length !== 1 || !identity) {
    return yield* new PersonalUpdateError({
      message: `Expected one valid macOS signing identity named ${name}. Set T3CODE_PERSONAL_SIGN_IDENTITY to its fingerprint.`,
    });
  }
  return identity;
});

interface Release {
  readonly version: string;
  readonly commit: string;
  readonly arch: "arm64" | "x64";
}

export const copyOfficial = Effect.fn("personal.copyOfficial")(function* (
  release: Release,
  output: string,
  scratch: string,
  installed: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = path.join(scratch, appName);
  const plist = path.join(installed, "Contents/Info.plist");
  const version = (yield* fs.exists(plist)) ? yield* appVersion(installed) : undefined;
  const archiveName = `T3-Code-${release.version}-${release.arch}.zip`;
  const cache = path.join(output, archiveName);
  const download = path.join(scratch, archiveName);
  if (
    version === release.version &&
    (yield* run("/usr/bin/codesign", ["--verify", `-R=${officialRequirement}`, installed]).pipe(
      Effect.isSuccess,
    ))
  ) {
    yield* copy(installed, app);
  } else {
    const cached = yield* fs.exists(cache);
    if (!cached) {
      yield* Console.log(`Downloading official ${archiveName}`);
      yield* run("/usr/bin/curl", [
        "-fsSL",
        "--proto",
        "=https",
        "--retry",
        "2",
        "--max-time",
        "300",
        `https://github.com/pingdotgg/t3code/releases/download/v${release.version}/${archiveName}`,
        "-o",
        download,
      ]);
    }
    yield* run("/usr/bin/ditto", ["-x", "-k", cached ? cache : download, scratch]);
  }
  yield* verifyApp(app, officialRequirement, release.version);
  yield* run("/usr/bin/lipo", [
    "-verify_arch",
    release.arch === "x64" ? "x86_64" : "arm64",
    path.join(app, executable),
  ]);
  if (yield* fs.exists(download)) yield* fs.rename(download, cache);
  return app;
});

const assemble = Effect.fn("personal.assemble")(function* (input: {
  release: Release;
  output: string;
  scratch: string;
  desktopDist: string;
  identity: string;
  source: string;
  stamp: string;
}) {
  const { release, output, scratch, desktopDist, identity, source, stamp } = input;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = yield* copyOfficial(release, output, scratch, source);
  const contents = path.join(app, "Contents");
  const resources = path.join(contents, "Resources");
  yield* fs.writeFileString(path.join(app, appStamp), stamp);
  const permissions = yield* run("/usr/bin/codesign", ["-d", "--xml", "--entitlements", "-", app]);
  const entitlements = path.join(scratch, "personal.plist");
  // Apple-issued application, Keychain and associated-domain grants belong to the upstream team.
  const local = Object.entries(Plist.parse(permissions)).filter(
    ([name, value]) => name.startsWith("com.apple.security.") && value === true,
  );
  yield* fs.writeFileString(entitlements, Plist.build(Object.fromEntries(local)));
  const work = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: "asar-" });
  const hash = yield* repackPersonalAsar({ resources, desktopDist, scratch: work, ...release });
  yield* run("/usr/libexec/PlistBuddy", [
    "-c",
    `Set :ElectronAsarIntegrity:Resources/app.asar:hash ${hash}`,
    path.join(contents, "Info.plist"),
  ]);
  for (const file of ["embedded.provisionprofile", "CodeResources", "Resources/app-update.yml"]) {
    yield* fs.remove(path.join(contents, file), { force: true });
  }
  yield* run("/usr/bin/codesign", [
    "--force",
    "--options",
    "runtime",
    "--timestamp=none",
    "--entitlements",
    entitlements,
    "--sign",
    identity,
    app,
  ]);
  yield* verifyApp(app, personalRequirement(identity), release.version);
});

const readPublicConfig = Effect.fn("personal.readPublicConfig")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const provider = ConfigProvider.fromDotEnvContents(
    yield* fs.readFileString(path.join(root, ".env.example")),
  );
  return yield* Config.all({
    T3CODE_CLERK_PUBLISHABLE_KEY: Config.NonEmptyString("T3CODE_CLERK_PUBLISHABLE_KEY"),
    T3CODE_CLERK_JWT_TEMPLATE: Config.NonEmptyString("T3CODE_CLERK_JWT_TEMPLATE"),
    T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: Config.NonEmptyString("T3CODE_CLERK_CLI_OAUTH_CLIENT_ID"),
    T3CODE_RELAY_URL: Config.NonEmptyString("T3CODE_RELAY_URL"),
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider));
});

const fingerprints = Effect.fn("personal.fingerprints")(function* (root: string, release: Release) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const git = (args: string[]) => run("git", args, { cwd: root });
  // Include working edits and untracked sources. The stable tag accounts for all unchanged files.
  const inputs = [
    "apps/desktop",
    "apps/web",
    "apps/server",
    "assets",
    "packages",
    "patches",
    "scripts/lib",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "vite*.ts",
    "tsconfig*.json",
    ".env.example",
  ];
  const files = [
    yield* git(["diff", "--name-only", "-z", "--no-renames", release.commit, "--", ...inputs]),
    yield* git(["ls-files", "--others", "--exclude-standard", "-z", "--", ...inputs]),
  ]
    .join("\0")
    .split("\0")
    .filter(Boolean)
    .sort();
  const shared = [release.commit, release.arch];
  const web: string[] = [];
  const desktop: string[] = [];
  for (const file of files) {
    if (/\.test\.tsx?$/.test(file)) continue;
    if (file.startsWith("apps/server/") || file.startsWith("packages/contracts/")) {
      return yield* new PersonalUpdateError({
        message: `The official backend must match the release. Check ${file}.`,
      });
    }
    const target = file.startsWith("apps/web/")
      ? web
      : file.startsWith("apps/desktop/")
        ? desktop
        : shared;
    const full = path.join(root, file);
    target.push(
      file,
      (yield* fs.exists(full))
        ? yield* digest.digestHex(Digest.sha256, yield* fs.readFile(full))
        : "deleted",
    );
  }
  return {
    desktop: yield* digest.digestHex(
      Digest.sha256,
      Buffer.from([...shared, ...desktop].join("\0")),
    ),
    web: yield* digest.digestHex(Digest.sha256, Buffer.from([...shared, ...web].join("\0"))),
  };
});

const publish = Effect.fn("personal.publish")(function* (
  output: string,
  scratch: string,
  names: string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Effect.forEach(names, (name) =>
    replaceDirectory(path.join(scratch, name), path.join(output, name)),
  ).pipe(Effect.scoped, Effect.uninterruptible);
  for (const name of names) {
    const prior = path.join(scratch, name);
    if (!(yield* fs.exists(prior))) continue;
    const backup = path.join(output, name + ".previous");
    yield* fs.remove(backup, { recursive: true, force: true });
    yield* fs.rename(prior, backup);
  }
});

const requireClosed = Effect.fn("personal.requireClosed")(function* (app: string) {
  if (yield* appIsRunning(app))
    return yield* fail("Quit the staged personal app before updating its desktop runtime.");
});

export const buildPersonal = Effect.fn("personal.build")(function* (
  force: boolean,
  locations: { installed: string; store: string },
  pinnedIdentity?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../../", import.meta.url));
  const arch = yield* HostProcess.Architecture;
  if ((yield* HostProcess.Platform) !== "darwin" || (arch !== "arm64" && arch !== "x64")) {
    return yield* new PersonalUpdateError({
      message: "Personal builds require macOS on Apple Silicon or Intel.",
    });
  }
  const git = (...args: string[]) => run("git", args, { cwd: root });
  if ((yield* git("branch", "--show-current")) !== "personal") {
    return yield* new PersonalUpdateError({ message: "Run this action on the personal branch." });
  }
  const tag = yield* git(
    "describe",
    "--tags",
    "--abbrev=0",
    "--match",
    "v[0-9]*.[0-9]*.[0-9]*",
    "--exclude",
    "*-*",
  );
  if (!/^v\d+\.\d+\.\d+$/.test(tag))
    return yield* new PersonalUpdateError({
      message: `Expected a stable upstream release. Found ${tag}.`,
    });
  const release: Release = {
    commit: yield* git("rev-parse", `${tag}^{commit}`),
    version: tag.slice(1),
    arch,
  };
  const output = path.join(root, "release/personal");
  yield* fs.makeDirectory(output, { recursive: true, mode: 0o700 });
  if ((yield* fs.realPath(output)) !== output)
    return yield* new PersonalUpdateError({
      message: "Use a real release/personal directory, not a symlink.",
    });
  yield* lockDirectory(output);
  const scratch = yield* fs.makeTempDirectoryScoped({ directory: output, prefix: ".build-" });
  const current = yield* fingerprints(root, release);
  const app = path.join(output, appName);
  const frontend = path.join(output, "frontend");
  const identity = pinnedIdentity ?? (yield* signingIdentity());
  const desktop = current.desktop + ":" + identity;
  const result = { app, frontend, release, output, identity, desktop, web: current.web };
  const buildApp =
    force ||
    !(yield* fs.exists(path.join(app, "Contents/Resources/app.asar"))) ||
    !(yield* matchesBuild(app, appStamp, desktop));
  const buildWeb =
    force ||
    !(yield* fs.exists(path.join(frontend, "index.html"))) ||
    !(yield* matchesBuild(frontend, webStamp, current.web));
  yield* Console.log(`Personal macOS ${arch} · ${tag}\nApp: ${app}\nCustom Frontend: ${frontend}`);
  if (!buildApp && !buildWeb) {
    yield* Console.log("Already up to date.");
    return result;
  }
  const env = {
    ...(yield* readPublicConfig(root)),
    APP_VERSION: release.version,
    T3CODE_WEB_SOURCEMAP: "false",
    T3CODE_BUILT_DEV: "0",
    T3CODE_DESKTOP_DEV: "0",
    T3CODE_SINGLE_ORIGIN_DEV: "1",
  };
  const targets: string[] = [];
  if (buildApp) {
    yield* requireClosed(app);
    yield* Console.log("Building the desktop entry points and signing a copy of the official app…");
    const desktopDist = path.join(scratch, "desktop");
    yield* run("vp", ["pack", "--out-dir", desktopDist, "--logLevel", "error"], {
      cwd: path.join(root, "apps/desktop"),
      env,
      extendEnv: true,
    });
    const stock = path.join(locations.store, officialBackup(release.version));
    const source = (yield* fs.exists(stock)) ? stock : locations.installed;
    yield* assemble({ release, output, scratch, desktopDist, identity, source, stamp: desktop });
    targets.push(appName);
  }
  if (buildWeb) {
    yield* Console.log("Building the custom frontend…");
    const webDist = path.join(scratch, "frontend");
    yield* run("vp", ["build", "--outDir", webDist, "--logLevel", "error"], {
      cwd: path.join(root, "apps/web"),
      env,
      extendEnv: true,
    });
    yield* fs.access(path.join(webDist, "index.html"));
    yield* fs.writeFileString(path.join(webDist, webStamp), current.web);
    targets.push("frontend");
  }
  const after = yield* fingerprints(root, release);
  if (current.desktop !== after.desktop || current.web !== after.web)
    return yield* new PersonalUpdateError({
      message: "Sources changed during the build. Run again.",
    });
  if (buildApp) yield* requireClosed(app);
  yield* publish(output, scratch, targets);
  yield* Console.log("Personal build ready.");
  return result;
}, Effect.provide(Digest.layerWebCrypto));

export const previewPersonal = Effect.fn("personal.preview")(function* (build: {
  app: string;
  frontend: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-personal-preview-" });
  const base = path.join(home, ".t3");
  const state = path.join(base, "userdata");
  yield* fs.makeDirectory(state, { recursive: true });
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
  yield* fs.writeFileString(path.join(state, "cli-command-first-launch"), "");
  yield* fs.writeFileString(
    path.join(state, "desktop-settings.json"),
    yield* encode({ customFrontend: { directory: build.frontend } }),
  );
  yield* Console.log(
    "Temporary preview. Closing this app discards its temporary settings and chat history.",
  );
  // The packaged app derives its Chromium profile from the home directory, independently of T3CODE_HOME.
  yield* run(
    path.join(build.app, executable),
    ["--use-mock-keychain", `--user-data-dir=${path.join(home, "profile")}`],
    {
      cwd: home,
      env: {
        HOME: home,
        CFFIXED_USER_HOME: home,
        T3CODE_HOME: base,
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin",
        SHELL: "/bin/zsh",
      },
      stdout: "ignore",
    },
  );
}, Effect.scoped);
