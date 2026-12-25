import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "vitest";

const testCompose =
  process.env.CINEMA_TEST_AZURE_COMPOSE === "1" ? it : it.skip;

testCompose(
  "updates a disposable Compose project and preserves its database and last healthy record",
  () => {
    const directory = mkdtempSync(join(tmpdir(), "cinema-azure-compose-"));
    const checkout = join(directory, "checkout");
    const state = join(directory, "state");
    const remote = join(directory, "repo.git");
    const project =
      "cinema-update-test-" + directory.split("-").at(-1).toLowerCase();
    const fixtureToken = "synthetic-fixture-only";
    const script = fileURLToPath(new URL("./deploy-azure.sh", import.meta.url));
    mkdirSync(checkout);
    mkdirSync(join(checkout, "services"));
    mkdirSync(join(checkout, "pg"));
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      XDG_STATE_HOME: state,
    };
    const run = (command, ...args) =>
      spawnSync(command, args, {
        cwd: checkout,
        env,
        encoding: "utf8",
        timeout: 180_000,
      });
    const checked = (command, ...args) => {
      const result = run(command, ...args);
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      return result.stdout.trim();
    };
    const write = (path, content) =>
      writeFileSync(join(checkout, path), content);
    const composeArgs = [
      "compose",
      "--project-name",
      project,
      "--env-file",
      ".env",
      "-f",
      "docker-compose.yml",
      "-f",
      "services/docker-compose.prod.yml",
    ];
    const compose = (...args) => checked("docker", ...composeArgs, ...args);
    const sql = (statement) =>
      compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "postgres",
        "-d",
        "core_db",
        "-v",
        "ON_ERROR_STOP=1",
        "-Atqc",
        statement,
      );
    const deploy = (sha, timeout = "30") =>
      run(
        "bash",
        script,
        "--project-name",
        project,
        "--commit",
        sha,
        "--wait-timeout",
        timeout,
      );
    const health = {
      test: ["CMD", "true"],
      interval: "1s",
      timeout: "1s",
      retries: 2,
    };
    const databaseEnv = {
      POSTGRES_PASSWORD: fixtureToken,
      CORE_DB_PASSWORD: fixtureToken,
      PAYMENT_DB_PASSWORD: fixtureToken,
      NOTIFICATION_DB_PASSWORD: fixtureToken,
    };
    const config = {
      services: {
        postgres: {
          build: { context: "./pg" },
          environment: databaseEnv,
          volumes: ["pgdata:/var/lib/postgresql/data"],
          healthcheck: {
            ...health,
            start_period: "20s",
            test: [
              "CMD",
              "pg_isready",
              "-h",
              "127.0.0.1",
              "-U",
              "postgres",
              "-d",
              "core_db",
            ],
          },
        },
        ...Object.fromEntries(
          ["core", "payment", "notification", "web"].map((name) => [
            name,
            {
              build: { context: ".", dockerfile: "App.Dockerfile" },
              healthcheck: { ...health },
              ...(name === "web"
                ? {}
                : {
                    environment: {
                      [name.toUpperCase() + "_DATABASE_URL"]:
                        "postgresql://" +
                        name +
                        "_role:" +
                        fixtureToken +
                        "@postgres:5432/" +
                        name +
                        "_db",
                    },
                  }),
            },
          ]),
        ),
        mailpit: {
          image: "alpine:3.22",
          command: ["sleep", "3600"],
          healthcheck: health,
        },
      },
      volumes: { pgdata: {} },
    };

    let composeStarted = false;
    try {
      checked("docker", "info", "--format", "{{.ServerVersion}}");
      write(".gitignore", ".env\n");
      writeFileSync(
        join(checkout, ".env"),
        "SYNTHETIC_VALUE=" + fixtureToken + "\n",
        { mode: 0o600 },
      );
      write("docker-compose.yml", JSON.stringify(config));
      write(
        "services/docker-compose.prod.yml",
        JSON.stringify({
          services: {
            core: {
              environment: {
                NODE_ENV: "production",
                COOKIE_SECURE: "true",
                DEMO_SEED_ENABLED: "false",
                APP_ORIGIN: "https://demo.example.test",
              },
            },
          },
        }),
      );
      write(
        "App.Dockerfile",
        'FROM alpine:3.22\nCOPY marker /marker\nCMD ["sleep", "3600"]\n',
      );
      write(
        "pg/Dockerfile",
        "FROM postgres:17-alpine\nCOPY init.sql /docker-entrypoint-initdb.d/\n",
      );
      copyFileSync(
        fileURLToPath(new URL("../docker/postgres/init.sql", import.meta.url)),
        join(checkout, "pg", "init.sql"),
      );
      write("marker", "initial");
      checked("git", "init", "-qb", "main");
      checked("git", "config", "user.name", "Deployment tests");
      checked("git", "config", "user.email", "deployment@example.test");
      const commit = (message) => {
        checked("git", "add", ".");
        checked("git", "commit", "-qm", message);
        return checked("git", "rev-parse", "HEAD");
      };
      const base = commit("existing stack");
      write("marker", "update");
      const target = commit("healthy update");
      config.services.core.healthcheck = { ...health, test: ["CMD", "false"] };
      write("docker-compose.yml", JSON.stringify(config));
      const unhealthy = commit("unhealthy update");
      checked("git", "init", "--bare", "-q", remote);
      checked("git", "remote", "add", "origin", remote);
      checked("git", "push", "-q", "origin", "main");
      checked("git", "checkout", "-q", "--detach", base);

      composeStarted = true;
      compose("up", "-d", "--build", "--wait", "--wait-timeout", "60");
      sql(
        "CREATE TABLE deployment_fixture (id integer PRIMARY KEY); INSERT INTO deployment_fixture VALUES (77)",
      );
      const owners = sql(
        "SELECT datname || ':' || pg_get_userbyid(datdba) FROM pg_database WHERE datname IN ('core_db','payment_db','notification_db') ORDER BY datname",
      );
      assert.equal(
        owners,
        "core_db:core_role\nnotification_db:notification_role\npayment_db:payment_role",
      );
      const volume = checked(
        "docker",
        "volume",
        "inspect",
        "--format",
        "{{.CreatedAt}}",
        project + "_pgdata",
      );
      for (const sha of [target, target]) {
        const result = deploy(sha);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, new RegExp("sha=" + sha));
        assert.doesNotMatch(
          result.stdout + result.stderr,
          new RegExp(fixtureToken),
        );
        assert.equal(sql("SELECT id FROM deployment_fixture"), "77");
      }
      const result = deploy(unhealthy, "10");
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /Readiness problem: core/);
      const evidence = readFileSync(
        join(state, "cinema-azure-deploy", project, "last-healthy"),
        "utf8",
      );
      assert.match(evidence, new RegExp("^sha=" + target));
      assert.equal(
        readFileSync(join(checkout, ".env"), "utf8"),
        "SYNTHETIC_VALUE=" + fixtureToken + "\n",
      );
      assert.equal(sql("SELECT id FROM deployment_fixture"), "77");
      assert.equal(
        checked(
          "docker",
          "volume",
          "inspect",
          "--format",
          "{{.CreatedAt}}",
          project + "_pgdata",
        ),
        volume,
      );
    } finally {
      if (composeStarted) run("docker", ...composeArgs, "down", "--volumes");
      rmSync(directory, { recursive: true, force: true });
    }
  },
  600_000,
);
