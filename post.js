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
const postsIA = require("./posts-ia.js");
const { generateImage, storyFromImage } = require("./image.js");

const TOKEN = process.env.IG_ACCESS_TOKEN;
// Login unificado (recomendado pela Meta): graph.facebook.com + ID da conta (IG_USER_ID).
// Com login do Instagram antigo: IG_GRAPH_BASE=https://graph.instagram.com/v24.0 e sem IG_USER_ID.
const GRAPH = process.env.IG_GRAPH_BASE || "https://graph.facebook.com/v24.0";
const DRY_RUN = process.env.DRY_RUN === "1";
const SKIP_GIT = process.env.SKIP_GIT === "1";
const ONLY_STORY = process.env.IG_ONLY_STORY === "1";
const MEDIA_DIR = path.join(__dirname, "media");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Seg e Qua: posts simples (2 por semana). Sex: post com imagem IA (1 por semana).
// 30 simples + 15 IA = 15 semanas por ciclo. POST_KIND=ia|simple e POST_INDEX forçam a escolha (testes/manual).
function pick(now = new Date()) {
  const hasAI = (i) => fs.existsSync(path.join(__dirname, "images", `ia-${String(i + 1).padStart(2, "0")}.jpg`));
  if (process.env.POST_INDEX !== undefined && process.env.POST_INDEX !== "") {
    const kind = process.env.POST_KIND === "ia" ? "ia" : "simple";
    const n = kind === "ia" ? postsIA.length : posts.length;
    return { kind, index: Number(process.env.POST_INDEX) % n };
  }
  const dow = now.getUTCDay(); // 1=seg, 3=qua, 5=sex
  const epoch = Date.UTC(2026, 11, 14); // segunda-feira em que a rotação começa (semana 1)
  const weeks = Math.max(0, Math.floor((now.getTime() - epoch) / (7 * 86400000)));
  if (dow === 5) {
    const i = weeks % postsIA.length;
    if (hasAI(i)) return { kind: "ia", index: i };
    return { kind: "simple", index: (weeks * 2 + 15) % posts.length }; // sem imagem IA pronta: usa um simples
  }
  const slot = dow === 3 ? 1 : 0;
  if (dow !== 1 && dow !== 3) {
    const start = Date.UTC(now.getUTCFullYear(), 0, 0);
    return { kind: "simple", index: Math.floor((now.getTime() - start) / 86400000) % posts.length };
  }
  return { kind: "simple", index: (weeks * 2 + slot) % posts.length };
}

// Execuções agendadas chegam muitas vezes horas (ou um dia) depois do previsto. Se uma execução agendada cair
// num dia sem publicação (ter, qui, sáb, dom), pertence ao dia anterior: usa a data e o post desse dia.
function effectiveNow() {
  const now = new Date();
  if (process.env.GITHUB_EVENT_NAME !== "schedule") return now;
  const dow = now.getUTCDay();
  if (dow === 1 || dow === 3 || dow === 5) return now;
  return new Date(now.getTime() - 86400000);
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

// Faz commit dos ficheiros e devolve os URLs públicos (por SHA) na mesma ordem.
function commitAndGetUrls(fileNames) {
  if (process.env.IMAGE_URL_OVERRIDE) return fileNames.map(() => process.env.IMAGE_URL_OVERRIDE);
  if (SKIP_GIT) throw new Error("SKIP_GIT sem IMAGE_URL_OVERRIDE");
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY em falta (corre isto no GitHub Actions).");

  git("config", "user.name", "github-actions[bot]");
  git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com");
  for (const f of fileNames) git("add", `media/${f}`);
  git("commit", "-m", `media: ${fileNames.join(", ")}`);
  git("push");
  const sha = git("rev-parse", "HEAD");
  return fileNames.map((f) => `https://raw.githubusercontent.com/${repo}/${sha}/media/${f}`);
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

async function publish(igId, params) {
  const container = await api("POST", `/${igId}/media`, params);
  let status = "IN_PROGRESS";
  for (let i = 0; i < 20 && status !== "FINISHED"; i++) {
    const s = await api("GET", `/${container.id}`, { fields: "status_code" });
    status = s.status_code;
    if (status === "ERROR" || status === "EXPIRED") throw new Error(`Contentor em estado ${status}.`);
    if (status !== "FINISHED") await sleep(3000);
  }
  if (status !== "FINISHED") throw new Error("O Instagram não terminou de processar a imagem a tempo.");
  return api("POST", `/${igId}/media_publish`, { creation_id: container.id });
}

(async () => {
  try {
    // Rede de segurança: no agendamento, se já saiu um post hoje (a 1.ª tentativa funcionou), não repete.
    const eff = effectiveNow();
    const today = eff.toISOString().slice(0, 10);
    if (process.env.GITHUB_EVENT_NAME === "schedule" && ![1, 3, 5].includes(eff.getUTCDay())) {
      console.log(`Execução agendada fora dos dias de publicação (${today}). Nada a fazer.`);
      return;
    }
    // Datas em que o agendamento automático não publica (ex.: Natal). Execuções manuais não são afetadas.
    const SKIP_DATES = (process.env.SKIP_DATES || "2026-12-25,2027-01-01").split(",");
    if (process.env.GITHUB_EVENT_NAME === "schedule" && SKIP_DATES.includes(today)) {
      console.log(`Hoje (${today}) está na lista de datas a saltar. Nada a fazer.`);
      return;
    }
    if (process.env.GITHUB_EVENT_NAME === "schedule" && fs.existsSync(MEDIA_DIR) &&
        fs.readdirSync(MEDIA_DIR).some((f) => f.startsWith(today + "-") && !f.endsWith("-story.jpg"))) {
      console.log(`Já existe um post de hoje (${today}). Nada a fazer.`);
      return;
    }
    const { kind, index } = pick(eff);
    const isAI = kind === "ia";
    const post = isAI ? postsIA[index] : posts[index];
    console.log(`Post ${kind} #${index}: ${isAI ? post.wall : post.headline}`);

    let feed, story;
    if (isAI) {
      const file = path.join(__dirname, "images", `ia-${String(index + 1).padStart(2, "0")}.jpg`);
      feed = fs.readFileSync(file);
      story = await storyFromImage(feed);
      console.log(`Imagem IA: ${path.basename(file)}`);
    } else {
      feed = await generateImage(post, index);
      story = await generateImage(post, index, { story: true });
      console.log("Imagens tipográficas geradas por código (feed 4:5 + story 9:16).");
    }
    const stamp = today;
    const base = `${stamp}-${kind}${String(index).padStart(2, "0")}-${Date.now() % 100000}`;
    const feedName = `${base}.jpg`, storyName = `${base}-story.jpg`;
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, feedName), feed);
    fs.writeFileSync(path.join(MEDIA_DIR, storyName), story);
    console.log(`Imagens: media/${feedName} (${(feed.length / 1024).toFixed(0)} KB), media/${storyName} (${(story.length / 1024).toFixed(0)} KB)`);

    if (DRY_RUN) {
      console.log("DRY_RUN: não publico.\nLegenda:\n" + post.caption);
      return;
    }
    if (!TOKEN) throw new Error("Falta IG_ACCESS_TOKEN.");

    const [feedUrl, storyUrl] = commitAndGetUrls([feedName, storyName]);
    console.log("URL feed:", feedUrl, "\nURL story:", storyUrl);
    await waitForUrl(feedUrl);
    await waitForUrl(storyUrl);

    let igId = process.env.IG_USER_ID;
    if (!igId) {
      const me = await api("GET", "/me", { fields: "user_id,username" });
      igId = me.user_id || me.id;
      console.log(`Conta: @${me.username}`);
    } else {
      console.log(`Conta (ID): ${igId}`);
    }

    if (!ONLY_STORY) {
      const params = { image_url: feedUrl, caption: post.caption };
      if (isAI && process.env.IG_AI_LABEL !== "0") params.is_ai_generated = "true";
      const published = await publish(igId, params);
      let link = "";
      try {
        const p = await api("GET", `/${published.id}`, { fields: "permalink" });
        link = p.permalink || "";
      } catch {}
      console.log("Publicado no Instagram!", link || published.id);
    } else {
      console.log("IG_ONLY_STORY: não publico o post, só o story.");
    }

    // Story: se falhar, o post já está publicado — avisa mas não repete o post.
    if (process.env.IG_STORY !== "0") {
      try {
        const st = await publish(igId, { image_url: storyUrl, media_type: "STORIES" });
        console.log("Story publicado!", st.id);
      } catch (e) {
        if (ONLY_STORY) throw e;
        console.log(`::warning::Post publicado, mas o story falhou: ${e.message}`);
      }
    }
  } catch (err) {
    console.error("Falhou:", err.message);
    process.exit(1);
  }
})();
