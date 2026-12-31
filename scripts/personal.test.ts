import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { prepareFrontend } from "./personal.ts";

const switchFrontend = Effect.fn("test.switchFrontend")(function* (file: string, choice: unknown) {
  const prefs = yield* prepareFrontend(file);
  yield* prefs.select(choice);
  return prefs.original;
});

const decode = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  return { fs, file: path.join(root, "desktop-settings.json") };
});

it.layer(NodeServices.layer)("personal frontend selection", (it) => {
  it.effect("restores the original pinned server without rewinding newer settings", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, file } = yield* fixture;
        yield* fs.writeFileString(
          file,
          '{"customFrontend":{"server":"https://example.test","publicKey":"pinned"},"unknown":true}',
        );
        const original = yield* Effect.scoped(switchFrontend(file, { directory: "/personal" }));
        assert.deepEqual(yield* decode(yield* fs.readFileString(file)), {
          customFrontend: { directory: "/personal" },
          unknown: true,
        });
        yield* fs.writeFileString(
          file,
          '{"customFrontend":{"directory":"/personal"},"unknown":false,"localEnvironmentEnabled":false}',
        );
        yield* Effect.scoped(switchFrontend(file, original));
        assert.deepEqual(yield* decode(yield* fs.readFileString(file)), {
          customFrontend: { server: "https://example.test", publicKey: "pinned" },
          unknown: false,
          localEnvironmentEnabled: false,
        });
      }),
    ),
  );

  it.effect("restores the bundled frontend by removing only the temporary selection", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, file } = yield* fixture;
        const original = yield* Effect.scoped(switchFrontend(file, { directory: "/personal" }));
        yield* fs.writeFileString(
          file,
          '{"customFrontend":{"directory":"/personal"},"mainWindowMaximized":true}',
        );
        yield* Effect.scoped(switchFrontend(file, original));
        assert.deepEqual(yield* decode(yield* fs.readFileString(file)), {
          mainWindowMaximized: true,
        });
      }),
    ),
  );

  it.effect("leaves the exact original file or its absence after a later deployment failure", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, file } = yield* fixture;
        const abort = Effect.scoped(
          switchFrontend(file, { directory: "/personal" }).pipe(
            Effect.andThen(Effect.fail("receipt write failed")),
          ),
        ).pipe(Effect.flip);
        assert.equal(yield* abort, "receipt write failed");
        assert.isFalse(yield* fs.exists(file));
        const previous = '\uFEFF{\n // local settings\n "customFrontend":{"directory":"/old"},\n}';
        yield* fs.writeFileString(file, previous);
        assert.equal(yield* abort, "receipt write failed");
        assert.equal(Buffer.from(yield* fs.readFile(file)).toString("utf8"), previous);
      }),
    ),
  );

  it.effect("preserves a dangling settings link if installation fails", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, file } = yield* fixture;
        const target = file + ".target";
        yield* fs.symlink(target, file);
        yield* Effect.scoped(
          switchFrontend(file, { directory: "/personal" }).pipe(
            Effect.andThen(Effect.fail("switch failed")),
          ),
        ).pipe(Effect.flip);
        assert.equal(yield* fs.readLink(file), target);
        assert.isFalse(yield* fs.exists(target));
      }),
    ),
  );

  it.effect("keeps a settings file edited by another writer during rollback", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, file } = yield* fixture;
        const newer = '{"mainWindowMaximized":true}';
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* switchFrontend(file, { directory: "/personal" });
            yield* fs.writeFileString(file, newer);
            return yield* Effect.fail("switch failed");
          }),
        ).pipe(Effect.flip);
        assert.equal(yield* fs.readFileString(file), newer);
      }),
    ),
  );
});
