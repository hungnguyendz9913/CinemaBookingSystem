import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, it } from "vitest";

const script = fileURLToPath(new URL("./deploy-azure.sh", import.meta.url));
const services = [
  "postgres",
  "core",
  "payment",
  "notification",
  "web",
  "mailpit",
];
const stub = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const arg = process.argv.slice(2);
const trace = path.join(__dirname, "trace");
const settings = JSON.parse(fs.readFileSync(path.join(__dirname, "settings.json")));
const images = ["postgres","core","payment","notification","web","mailpit"];
const command = arg[0] === "compose" && arg.includes("-f") ? arg.slice(arg.lastIndexOf("-f") + 2) : arg;
const [op, sub, ...rest] = command;
const secret = "synthetic-deploy-secret-canary";
const id = (n) => "sha256:" + String(n).repeat(64);
const manifest = (name) => "sha256:" + String.fromCharCode(97 + images.indexOf(name)).repeat(64);
const print = (value) => console.log(value);
const fail = () => { console.error(secret); process.exitCode = 1; };
fs.appendFileSync(trace, JSON.stringify(arg) + "\n");
if (op === "version") print("linux/amd64");
else if (op === "info" || (op === "compose" && sub === "version")) print("ok");
else if (op === "compose" && sub === "up") print("--wait-timeout");
else if (op === "config") {
  if (settings.invalid) { fail(); return; }
  const services = Object.fromEntries(images.map((name) => [name, {build: { context:"." }, healthcheck: {test: ["CMD", "true"]}, environment: {}}]));
  delete services.mailpit.build;
  services.mailpit.image = "test/mail";
  for (const [service, variable] of Object.entries({core:"CORE_DATABASE_URL",payment:"PAYMENT_DATABASE_URL",notification:"NOTIFICATION_DATABASE_URL"})) {
    services[service].environment[variable] = "postgresql://" + service + "_role:" + secret + "@postgres:5432/" + service + "_db";
  }
  Object.assign(services.core.environment, {NODE_ENV:"production",COOKIE_SECURE:"true",DEMO_SEED_ENABLED:settings.insecure?"true":"false",APP_ORIGIN:"https://demo.example.test"});
  services.postgres.volumes = [{type:"volume",source:"pgdata",target:"/var/lib/postgresql/data"}];
  print(JSON.stringify({ name: "existing", services, volumes: { pgdata: {name:settings.wrongVolume?"fresh_pgdata":"existing_pgdata"} } }));
} else if (op === "volume" && sub === "inspect") print(JSON.stringify({"com.docker.compose.project":"existing","com.docker.compose.volume":"pgdata"}));
else if (arg[0] === "ps" && sub === "--all") print("container-postgres");
else if (op === "inspect" && command.at(-1) === "container-postgres" && sub === "--type" && command[4].includes("Mounts")) {
  print(JSON.stringify({project:settings.wrongProject?"different":"existing",mount:"existing_pgdata"}));
} else if (op === "inspect" && sub === "--type" && command[4].includes("ImageManifestDescriptor")) {
  const service = command.at(-1).replace("container-", "");
  if (!settings.noManifest) print(settings.wrongImage === service ? id(9) : manifest(service));
} else if (op === "inspect" && sub === "--type") {
  const service = command.at(-1).replace("container-", "");
  const digest = id([settings.wrongImage, settings.rebuiltIndex].includes(service) ? 9 : images.indexOf(service)+1);
  print(digest + " " + (settings.unhealthy === service ? "unhealthy" : "healthy"));
} else if (op === "pull") print("ok");
else if (op === "build") {
  if (settings.failBuild === sub) fail();
  else if (settings.pauseBuild === sub) {
    const marker = path.join(__dirname,"release");
    const timer = setInterval(() => {if(fs.existsSync(marker)) clearInterval(timer);},20);
    if(fs.existsSync(marker)) clearInterval(timer);
  }
} else if (op === "image") {
  const name = command.at(-1).replace("existing-", "");
  if (command.includes("--platform")) {
    if (settings.noManifest) fail(); else print(manifest(images[Number(name.at(-1)) - 1]));
  } else print(id(name === "test/mail" ? 6 : images.indexOf(name)+1));
} else if (op === "up") { if (settings.failUp) fail(); }
else if (op === "ps") {
  const service = command.at(-1);
  if (settings.missing !== service) print("container-" + service);
} else fail();
`;

let root, checkout, home, bin, remote, initial, target, env;
const run = (file, args, cwd = checkout, options = {}) =>
  spawnSync(file, args, { cwd, env, encoding: "utf8", ...options });
const git = (...args) => {
  const result = run("git", args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const write = (path, content) => writeFileSync(path, content);
const setup = (settings = {}) =>
  write(join(bin, "settings.json"), JSON.stringify(settings));
const args = (...selector) => [
  script,
  "--project-name",
  "existing",
  ...selector,
];
const deploy = (...selector) => run("bash", args(...selector));
const calls = () => {
  const trace = join(bin, "trace");
  return existsSync(trace)
    ? readFileSync(trace, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
};
const assertSuccess = (result) => assert.equal(result.status, 0, result.stderr);
const assertFailed = (result, pattern) => {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /synthetic-deploy-secret-canary/,
  );
};
const healthyRecord = () =>
  join(
    home,
    ".local",
    "state",
    "cinema-azure-deploy",
    "existing",
    "last-healthy",
  );

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cinema-deploy-"));
  checkout = join(root, "deployment checkout");
  home = join(root, "home");
  bin = join(root, "bin");
  remote = join(root, "remote.git");
  for (const dir of [checkout, home, bin]) mkdirSync(dir);
  env = {
    ...process.env,
    HOME: home,
    XDG_STATE_HOME: join(home, ".local/state"),
    PATH: bin + delimiter + process.env.PATH,
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Deployment tests");
  git("config", "user.email", "deployment@example.test");
  write(join(checkout, ".gitignore"), ".env\nlocal-cert\n");
  write(join(checkout, ".env"), "TOKEN=synthetic-deploy-secret-canary\n");
  chmodSync(join(checkout, ".env"), 0o600);
  write(join(checkout, "local-cert"), "fixture");
  mkdirSync(join(checkout, "services"));
  write(join(checkout, "docker-compose.yml"), "");
  write(join(checkout, "services", "docker-compose.prod.yml"), "");
  git("add", ".");
  git("commit", "-qm", "base");
  initial = git("rev-parse", "HEAD");
  write(join(checkout, "version"), "target");
  git("add", "version");
  git("commit", "-qm", "target");
  target = git("rev-parse", "HEAD");
  git("tag", "-a", "demo-v1", "-m", "demo");
  git("init", "--bare", "-q", remote);
  git("remote", "add", "origin", remote);
  git("push", "-q", "origin", "main", "--tags");
  git("checkout", "-q", "--detach", initial);
  write(join(bin, "docker"), stub);
  chmodSync(join(bin, "docker"), 0o700);
  setup();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("revision selection and preflight", () => {
  it.each([
    ["--branch", "main"],
    ["--tag", "demo-v1"],
    ["--commit", null],
  ])("pins %s to the selected commit", (flag, value) => {
    assertSuccess(deploy(flag, value ?? target));
    assert.equal(git("rev-parse", "HEAD"), target);
    assert.equal(git("rev-parse", "refs/heads/main"), target);
    if (flag === "--branch") {
      git("push", "-q", "--force", "origin", initial + ":refs/heads/main");
      assert.equal(git("rev-parse", "HEAD"), target);
    }
  });
  it("rejects missing, invalid and ambiguous selectors", () => {
    for (const invalid of [
      [],
      ["--tag", "nonexistent"],
      ["--branch", "main", "--commit", target],
    ]) {
      assertFailed(deploy(...invalid), /revision|selector/i);
      assert.equal(git("rev-parse", "HEAD"), initial);
    }
    assert.ok(!calls().some((call) => call.includes("build")));
  });
  it.each(["tracked", "untracked", "interrupted"])(
    "preserves %s checkout state",
    (kind) => {
      if (kind === "tracked")
        write(join(checkout, "docker-compose.yml"), "operator edit");
      if (kind === "untracked")
        write(join(checkout, "operator-file"), "operator edit");
      if (kind === "interrupted")
        write(join(checkout, ".git", "CHERRY_PICK_HEAD"), target + "\n");
      assertFailed(deploy("--branch", "main"), /local changes|in-progress Git/);
      assert.equal(git("rev-parse", "HEAD"), initial);
      assert.deepEqual(calls(), []);
    },
  );
  it("guards ignored files that a target would overwrite", () => {
    git("checkout", "-q", "main");
    git("add", "-f", "local-cert");
    git("commit", "-qm", "track fixture");
    git("push", "-q", "origin", "main");
    git("checkout", "-q", "--detach", initial);
    write(join(checkout, "local-cert"), "operator proof");
    assertFailed(deploy("--branch", "main"), /checkout|overwrite/);
    assert.equal(
      readFileSync(join(checkout, "local-cert"), "utf8"),
      "operator proof",
    );
    assert.equal(git("rev-parse", "HEAD"), initial);
  });
  it("refuses a concurrent deployment", async () => {
    setup({ pauseBuild: "postgres" });
    const active = spawn("bash", args("--branch", "main"), {
      cwd: checkout,
      env,
      stdio: "ignore",
    });
    const exited = new Promise((resolve) => active.on("exit", resolve));
    try {
      for (
        let attempt = 0;
        attempt < 50 && !calls().some((call) => call.includes("build"));
        attempt += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      assert.ok(
        calls().some((call) => call.includes("build")),
        "first run must reach build",
      );
      assertFailed(deploy("--branch", "main"), /deployment.*progress/i);
    } finally {
      write(join(bin, "release"), "");
      await exited;
    }
  });
});

describe("production update", () => {
  it("requires a safe Docker ignore name for an in-checkout environment file", () => {
    const inCheckout = join(checkout, "local-cert");
    chmodSync(inCheckout, 0o600);
    assertFailed(
      deploy("--branch", "main", "--env-file", inCheckout),
      /excluded from Docker builds/,
    );
    assert.equal(git("rev-parse", "HEAD"), initial);
    const external = join(root, "production-config");
    write(external, "TOKEN=synthetic-deploy-secret-canary\n");
    chmodSync(external, 0o600);
    assertSuccess(deploy("--branch", "main", "--env-file", external));
  });

  it.each(["invalid", "insecure", "wrongVolume", "wrongProject"])(
    "blocks %s configuration before building",
    (failure) => {
      setup({ [failure]: true });
      assertFailed(deploy("--branch", "main"), /configuration|project|volume/i);
      assert.ok(!calls().some((call) => call.includes("build")));
    },
  );
  it("builds sequentially and uses explicit production Compose files", () => {
    assertSuccess(deploy("--branch", "main"));
    const compose = calls().filter(
      (call) => call[0] === "compose" && call.includes("-f"),
    );
    assert.ok(
      compose.every(
        (call) =>
          call.includes("docker-compose.yml") &&
          call.includes("services/docker-compose.prod.yml") &&
          !call.includes("docker-compose.override.yml"),
      ),
    );
    const builds = compose.filter((call) => call.includes("build"));
    assert.deepEqual(
      builds.map((call) => call.at(-1)),
      services.slice(0, 5),
    );
    assert.match(
      readFileSync(join(checkout, ".env"), "utf8"),
      /synthetic-deploy-secret-canary/,
    );
    assert.equal(readFileSync(join(checkout, "local-cert"), "utf8"), "fixture");
    assert.ok(
      compose.some(
        (call) =>
          call.includes("--no-build") && call.includes("--wait-timeout"),
      ),
    );
  });
  it("leaves services in place on build failure", () => {
    setup({ failBuild: "payment" });
    assertFailed(deploy("--branch", "main"), /build.*payment/i);
    assert.ok(!calls().some((call) => call.includes("--no-build")));
  });
});

describe("readiness and deployment evidence", () => {
  it("records the exact SHA and six running images only on success", () => {
    const result = deploy("--branch", "main");
    assertSuccess(result);
    const record = readFileSync(healthyRecord(), "utf8");
    assert.match(record, new RegExp("sha=" + target));
    assert.equal((record.match(/sha256:/g) ?? []).length, 6);
    assert.doesNotMatch(
      result.stdout + result.stderr + record,
      /synthetic-deploy-secret-canary/,
    );
  });
  it("accepts an unchanged platform image after a cached rebuild changes its index digest", () => {
    setup({ rebuiltIndex: "core" });
    assertSuccess(deploy("--branch", "main"));
    assert.match(
      readFileSync(healthyRecord(), "utf8"),
      new RegExp("^core=sha256:9{64}$", "m"),
    );
  });
  it.each([
    { unhealthy: "core", failUp: true },
    { missing: "notification" },
    { wrongImage: "web" },
    { rebuiltIndex: "core", noManifest: true },
  ])(
    "retains the last healthy result on failure %j",
    (failure) => {
      assertSuccess(deploy("--commit", initial));
      const record = readFileSync(healthyRecord(), "utf8");
      setup(failure);
      const result = deploy("--branch", "main");
      assertFailed(result, /health|readiness|startup/i);
      assert.match(result.stderr, new RegExp(target));
      assert.match(result.stderr, new RegExp(initial));
      assert.equal(readFileSync(healthyRecord(), "utf8"), record);
    },
    15_000,
  );
});
