/**
 * post.js
 * Escolhe o post do dia, gera a imagem (JPEG), faz commit em media/ para ter
 * um URL público, e publica no Instagram (Content Publishing API).
 *
 * Variáveis de ambiente:
 *   IG_ACCESS_TOKEN  (obrigatória) token de longa duração do Instagram
 * Opcionais (testes): DRY_RUN=1, SKIP_GIT=1, POST_INDEX=n,
 *   IG_GRAPH_BASE, IMAGE_URL_OVERRIDE
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const posts = require("./posts.js");
const { generateImage } = require("./image.js");

const TOKEN = process.env.IG_ACCESS_TOKEN;
// Login unificado (recomendado pela Meta): graph.facebook.com + ID da conta (IG_USER_ID).
// Com login do Instagram antigo: IG_GRAPH_BASE=https://graph.instagram.com/v24.0 e sem IG_USER_ID.
const GRAPH = process.env.IG_GRAPH_BASE || "https://graph.facebook.com/v24.0";
const DRY_RUN = process.env.DRY_RUN === "1";
const SKIP_GIT = process.env.SKIP_GIT === "1";
const MEDIA_DIR = path.join(__dirname, "media");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pickIndex(now = new Date()) {
  if (process.env.POST_INDEX !== undefined && process.env.POST_INDEX !== "") {
    return Number(process.env.POST_INDEX) % posts.length;
  }
  const dow = now.getUTCDay(); // 1=seg, 3=qua, 5=sex
  const slot = { 1: 0, 3: 1, 5: 2 }[dow];
  if (slot === undefined) {
    const start = Date.UTC(now.getUTCFullYear(), 0, 0);
    const doy = Math.floor((now.getTime() - start) / 86400000);
    return doy % posts.length;
  }
  const epoch = Date.UTC(2026, 0, 5); // segunda-feira
  const weeks = Math.max(0, Math.floor((now.getTime() - epoch) / (7 * 86400000)));
  return (weeks * 3 + slot) % posts.length;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function commitAndGetUrl(fileName) {
  if (process.env.IMAGE_URL_OVERRIDE) return process.env.IMAGE_URL_OVERRIDE;
  if (SKIP_GIT) throw new Error("SKIP_GIT sem IMAGE_URL_OVERRIDE");
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY em falta (corre isto no GitHub Actions).");

  git("config", "user.name", "github-actions[bot]");
  git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com");
  git("add", `media/${fileName}`);
  git("commit", "-m", `media: ${fileName}`);
  git("push");
  const sha = git("rev-parse", "HEAD");
  return `https://raw.githubusercontent.com/${repo}/${sha}/media/${fileName}`;
}

async function waitForUrl(url) {
  for (let i = 0; i < 12; i++) {
    try {
      const r = await fetch(url, { method: "HEAD" });
      if (r.ok) return;
    } catch {}
    await sleep(5000);
  }
  throw new Error("O URL público da imagem não ficou disponível a tempo.");
}

async function api(method, endpoint, params = {}) {
  const url = new URL(`${GRAPH}${endpoint}`);
  const init = { method };
  if (method === "GET") {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  } else {
    init.headers = { "Content-Type": "application/x-www-form-urlencoded" };
    init.body = new URLSearchParams(params).toString();
  }
  init.headers = { ...(init.headers || {}), Authorization: `Bearer ${TOKEN}` };
  const res = await fetch(url, init);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Instagram API ${res.status} em ${endpoint}: ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

(async () => {
  try {
    const index = pickIndex();
    const post = posts[index];
    console.log(`Post #${index}: ${post.headline}`);

    // Se existir uma imagem pré-feita (images/NN.jpg), usa-a; senão gera a tipográfica.
    const nn = String(index + 1).padStart(2, "0");
    const premade = path.join(__dirname, "images", `${nn}.jpg`);
    const usePremade = fs.existsSync(premade);
    const jpeg = usePremade ? fs.readFileSync(premade) : await generateImage(post, index);
    console.log(usePremade ? `Imagem pré-feita: images/${nn}.jpg` : "Imagem tipográfica gerada por código.");
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `${stamp}-${String(index).padStart(2, "0")}-${Date.now() % 100000}.jpg`;
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, fileName), jpeg);
    console.log(`Imagem gerada (${(jpeg.length / 1024).toFixed(0)} KB): media/${fileName}`);

    if (DRY_RUN) {
      console.log("DRY_RUN: não publico.\nLegenda:\n" + post.caption);
      return;
    }
    if (!TOKEN) throw new Error("Falta IG_ACCESS_TOKEN.");

    const imageUrl = commitAndGetUrl(fileName);
    console.log("URL da imagem:", imageUrl);
    await waitForUrl(imageUrl);

    let igId = process.env.IG_USER_ID;
    if (!igId) {
      const me = await api("GET", "/me", { fields: "user_id,username" });
      igId = me.user_id || me.id;
      console.log(`Conta: @${me.username}`);
    } else {
      console.log(`Conta (ID): ${igId}`);
    }

    const params = { image_url: imageUrl, caption: post.caption };
    // Marca como gerada por IA quando a imagem vem de um gerador (images/NN.jpg).
    if (usePremade && process.env.IG_AI_LABEL !== "0") params.is_ai_generated = "true";
    const container = await api("POST", `/${igId}/media`, params);

    let status = "IN_PROGRESS";
    for (let i = 0; i < 20 && status !== "FINISHED"; i++) {
      const s = await api("GET", `/${container.id}`, { fields: "status_code" });
      status = s.status_code;
      if (status === "ERROR" || status === "EXPIRED") throw new Error(`Contentor em estado ${status}.`);
      if (status !== "FINISHED") await sleep(3000);
    }
    if (status !== "FINISHED") throw new Error("O Instagram não terminou de processar a imagem a tempo.");

    const published = await api("POST", `/${igId}/media_publish`, { creation_id: container.id });
    let link = "";
    try {
      const p = await api("GET", `/${published.id}`, { fields: "permalink" });
      link = p.permalink || "";
    } catch {}
    console.log("Publicado no Instagram!", link || published.id);
  } catch (err) {
    console.error("Falhou:", err.message);
    process.exit(1);
  }
})();
