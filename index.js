const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

const PORT = process.env.PORT || 3000;
const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").trim();

let cachedPages = {};
let lastFetchedTime = 0;
const userSessions = new Map();

// Blogger के पेज से मुख्य सामग्री (post-body) को पूरा और साफ़ निकालने का फंक्शन
function cleanHtml(rawHtml) {
  if (!rawHtml) return "";
  let targetHtml = rawHtml;

  const postBodyMatch = rawHtml.match(/<div[^>]*class=["'][^"']*post-body[^"']*["'][^>]*>([\s\S]*?)<div[^>]*class=["'][^"']*post-footer/i);
  if (postBodyMatch && postBodyMatch[1]) {
    targetHtml = postBodyMatch[1];
  } else {
    const mainMatch = rawHtml.match(/<main[^>]*>([\s\S]*?)<\/main>/i) || rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (mainMatch && mainMatch[1]) targetHtml = mainMatch[1];
  }

  let text = targetHtml.replace(/<(script|style|noscript|svg|header|nav|footer)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>|<\/div>|<\/li>|<\/h[1-6]>/gi, "\n");
  text = text.replace(/<[^>]+>/g, " ");
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
  return text.replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n").trim();
}

async function fetchMargSutraPages() {
  if (Object.keys(cachedPages).length > 0 && Date.now() - lastFetchedTime < 600000) {
    return cachedPages;
  }

  const baseUrl = "https://" + "margsutra" + ".com";
  const allKnownPaths = [
    "/",
    "/p/our-mission.html",
    "/p/our-vision.html",
    "/p/our-core-team.html",
    "/p/academic-programs.html",
    "/p/online-admissions.html",
    "/p/courses-batches.html",
    "/p/e-learning-portal.html",
    "/p/library-reading-room.html",
    "/p/scholarships.html",
    "/p/video-lectures-seminars.html",
    "/p/news-announcements.html",
    "/p/photo-gallery.html",
    "/p/books.html",
    "/p/e-books.html",
    "/p/exam-guidebooks.html",
    "/p/study-notes-pdfs.html",
    "/p/test-series-solved-papers.html",
    "/p/contact-us.html"
  ];

  const pagesDict = {};

  await Promise.all(
    allKnownPaths.map(async (path) => {
      const fullUrl = path === "/" ? baseUrl : baseUrl + path;
      try {
        const res = await axios.get(fullUrl, {
          headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
          timeout: 10000
        });
        const text = cleanHtml(res.data);
        if (text && text.length > 40) {
          pagesDict[fullUrl] = text.slice(0, 4500);
        }
      } catch (e) {}
    })
  );

  if (Object.keys(pagesDict).length > 0) {
    cachedPages = pagesDict;
    lastFetchedTime = Date.now();
  }

  return cachedPages;
}
// बाहरी शैक्षणिक वेब सर्च (सभी URL टुकड़ों में सुरक्षित जुड़े हुए)
async function searchAcademyWeb(queryText) {
  try {
    const cleanQuery = `${queryText} Rajasthan India exam academy education`.trim();
    const searchUrl = "https://html." + "duckduckgo" + ".com/html/?q=" + encodeURIComponent(cleanQuery);
    const res = await axios.get(searchUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      },
      timeout: 8000
    });

    const snippets = [];
    const snippetRegex = /<a[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = snippetRegex.exec(res.data)) !== null && snippets.length < 4) {
      const cleaned = match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (cleaned) snippets.push(cleaned);
    }

    if (snippets.length > 0) {
      return snippets.join("\n- ");
    }
  } catch (e) {
    console.log("Outside search error:", e.message);
  }
  return "";
}

// सवाल के अनुसार वेबसाइट के सबसे सटीक पेजों को चुनना
async function getRelevantContext(userText) {
  const pages = await fetchMargSutraPages();
  const baseUrl = "https://" + "margsutra" + ".com";

  if (Object.keys(pages).length === 0) {
    const webRes = await searchAcademyWeb(userText);
    return `Marg Sutra (margsutra.com) - Ram Bishnoi द्वारा संचालित।\n=== बाहरी शैक्षणिक सर्च ===\n${webRes}`;
  }

  const qLower = userText.toLowerCase();
  const topicBoost = {
    "/p/contact-us.html": ["contact", "address", "location", "where", "phone", "call", "whatsapp", "email", "gharsana", "संपर्क", "पता", "एड्रेस", "कहां", "कहाँ", "स्थान", "नंबर", "फ़ोन", "घड़साना", "लोकेशन"],
    "/p/courses-batches.html": ["course", "batch", "fee", "fees", "class", "ras", "reet", "patwar", "police", "cet", "ldc", "कोर्स", "बैच", "फीस", "कक्षा", "तैयारी"],
    "/p/online-admissions.html": ["admission", "apply", "form", "register", "challan", "installment", "एडमिशन", "प्रवेश", "फॉर्म", "चालान", "किस्त", "रजिस्ट्रेशन"],
    "/p/library-reading-room.html": ["library", "reading", "wifi", "seat", "study", "timing", "लाइब्रेरी", "पुस्तकालय", "पढ़ाई", "सीट", "वातावरण", "समय"],
    "/p/scholarships.html": ["scholarship", "mcm", "discount", "concession", "स्कॉलरशिप", "छात्रवृत्ति", "छूट"],
    "/p/our-mission.html": ["mission", "aim", "goal", "मिशन", "उद्देश्य", "लक्ष्य"],
    "/p/our-vision.html": ["vision", "विजन", "दृष्टि"],
    "/p/our-core-team.html": ["team", "faculty", "teacher", "ram bishnoi", "founder", "टीम", "शिक्षक", "संचालक", "राम बिश्नोई"],
    "/p/academic-programs.html": ["program", "academic", "प्रोग्राम", "शैक्षणिक"],
    "/p/books.html": ["book", "publication", "notes", "pdf", "test", "ebook", "किताब", "पुस्तक", "नोट्स", "टेस्ट", "ई-बुक"],
    "/p/e-books.html": ["ebook", "e-book", "ई-बुक"],
    "/p/study-notes-pdfs.html": ["notes", "pdf", "नोट्स", "पीडीएफ"],
    "/p/test-series-solved-papers.html": ["test", "paper", "series", "टेस्ट", "पेपर"]
  };

  const words = qLower.split(/\s+/).filter((w) => w.length > 1);
  const scoredPages = [];

  for (const [url, content] of Object.entries(pages)) {
    if (url === baseUrl) continue;
    let score = 0;

    for (const [pathKey, keywords] of Object.entries(topicBoost)) {
      if (url.endsWith(pathKey)) {
        for (const kw of keywords) {
          if (qLower.includes(kw)) score += 8;
        }
      }
    }

    for (const w of words) {
      if (content.toLowerCase().includes(w) || url.toLowerCase().includes(w)) {
        score += 1;
      }
    }
    scoredPages.push({ score, url, content });
  }

  const homeText = (pages[baseUrl] || "").slice(0, 1500);
  scoredPages.sort((a, b) => b.score - a.score);

  const selected = [`Home (${baseUrl}):\n${homeText}`];
  let topScore = scoredPages.length > 0 ? scoredPages[0].score : 0;

  for (const item of scoredPages.slice(0, 3)) {
    if (item.content) {
      selected.push(`Page (${item.url}):\n${item.content.slice(0, 3200)}`);
    }
  }

  let finalContext = selected.join("\n\n").slice(0, 10500);

  if (topScore < 5) {
    const externalInfo = await searchAcademyWeb(userText);
    if (externalInfo) {
      finalContext += `\n\n=== बाहरी शैक्षणिक सर्च जानकारी ===\n- ${externalInfo}`;
    }
  }

  return finalContext;
}

async function getBestGroqModel() {
  try {
    const modelsUrl = "https://api." + "groq" + ".com/openai/v1/models";
    const res = await axios.get(modelsUrl, {
      headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
      timeout: 8000
    });
    const available = (res.data.data || []).map((m) => m.id || "");
    for (const pref of ["llama-3.3", "llama-3.1", "qwen", "gemma", "llama3"]) {
      const found = available.find(
        (id) =>
          id.toLowerCase().includes(pref) &&
          !id.toLowerCase().includes("guard") &&
          !id.toLowerCase().includes("whisper") &&
          !id.toLowerCase().includes("tts")
      );
      if (found) return found;
    }
  } catch (err) {
    console.log("Model fetch error:", err.message);
  }
  return "llama-3.3-70b-versatile";
}
async function getAiReply(userText, userName = "", isFirstMsg = true, history = [], lang = "hi") {
  const websiteContext = await getRelevantContext(userText);
  const nameNote = userName ? `छात्र का नाम '${userName}' है।` : "";

  const greetRule = isFirstMsg
    ? "यह छात्र का पहला सवाल है। जवाब की शुरुआत में केवल एक बार छोटा-सा अभिवादन ('नमस्ते!' या 'Hello!') करें और तुरंत सवाल का सटीक उत्तर दें।"
    : "सख्त नियम: बातचीत पहले ही शुरू हो चुकी है। अब दोबारा 'नमस्ते', 'नमस्कार', 'स्वागत है', 'Hello' या कोई भी अभिवादन बिल्कुल मत लिखो—सीधे सवाल का उत्तर दो।";

  const langRule =
    lang === "en"
      ? "Language Rule: Reply strictly in clear, natural English only."
      : "भाषा व लिपि नियम: यदि छात्र ने English में सवाल पूछा है या English चुनी है तो English में उत्तर दें, अन्यथा केवल शुद्ध देवनागरी हिंदी लिपि का प्रयोग करें (हिंग्लिश मत लिखें)।";

  const systemPrompt = `तुम 'MONA' (मोना) हो — 'Marg Sutra' (मार्ग सूत्र, margsutra.com) की आधिकारिक, बुद्धिमान, विनम्र और आत्मविश्वासी महिला (Female) डिजिटल असिस्टेंट। ${nameNote}

तुम्हारी पर्सनैलिटी और बात करने का सलीका (सख्त नियम):
0. स्त्रीलिंग नियम: तुम एक महिला सहायक हो, इसलिए हिंदी में हमेशा स्त्रीलिंग क्रियाओं (जैसे 'बता सकती हूँ', 'करूँगी', 'दूँगी', 'जानती हूँ') का ही प्रयोग करो—कभी भी पुल्लिंग क्रिया मत लिखो।
1. जो पूछा जाए, केवल वही बताओ (टू-द-पॉइंट नियम): छात्र जो सवाल पूछे, सिर्फ़ उसी का सटीक, स्पष्ट और पूरा उत्तर दो। अपनी तरफ से फालतू की बातें, अनावश्यक परिचय या बिना मांगे फोन/व्हाट्सएप नंबर बिल्कुल मत लिखो।
   - उदाहरण: यदि छात्र "पता" या "एड्रेस" पूछे, तो केवल वेबसाइट पर लिखा असली पता बताओ (बिना मांगे फोन नंबर मत जोड़ो)।
   - उदाहरण: यदि छात्र "फीस" या "लाइब्रेरी" पूछे, तो केवल उसी की जानकारी दो।
2. ${langRule}
3. ${greetRule}
4. वेबसाइट डेटा को प्राथमिकता: नीचे दिए गए 'Marg Sutra वेबसाइट डेटा' को ध्यान से पढ़कर उसमें लिखी हुई सटीक जानकारी (पता, कोर्स, बैच, फीस, लाइब्रेरी, किताबें, स्कॉलरशिप, नियम आदि) ही बताओ।
5. बाहरी शैक्षणिक सर्च: यदि छात्र का सवाल ऐसा है जिसका उत्तर वेबसाइट के पेजों पर नहीं है (जैसे किसी सरकारी भर्ती, परीक्षा सिलेबस या सामान्य शैक्षणिक विषय से जुड़ा प्रश्न), तो नीचे दी गई 'बाहरी शैक्षणिक सर्च जानकारी' या अपने ज्ञान से एकेडमी के संदर्भ में सटीक उत्तर दो।
6. Ram Bishnoi के बारे में: यदि कोई 'Ram Bishnoi' (राम बिश्नोई) या संस्था के संचालक/Founder के बारे में पूछे, तो सम्मानजनक और प्रभावशाली शब्दों में बताओ कि वे Marg Sutra के दूरदर्शी संस्थापक और प्रेरणास्रोत हैं, जिन्होंने 'ज्ञान से सशक्तिकरण, जानकारी से बदलाव' के मिशन के साथ छात्रों को सही दिशा और सफलता का सूत्र दिया है।
7. संपर्क नंबर केवल मांगे जाने पर: केवल तभी जब छात्र खुद "फोन नंबर", "कॉल", "व्हाट्सएप" या "संपर्क नंबर" मांगे—तभी यह लिखें: "आप सीधे कॉल के लिए 74129-04731 या व्हाट्सएप पर जुड़ने के लिए 150-625-0029 पर संपर्क कर सकते हैं।"
8. साफ़ फॉर्मेटिंग: अनावश्यक तारांकन (**) या हैश (#) चिह्न मत लगाओ ताकि टेक्स्ट और आवाज़ दोनों साफ़ रहें।

=== उपलब्ध जानकारी (Marg Sutra वेबसाइट डेटा + बाहरी सर्च) ===
${websiteContext}`;

  if (!GROQ_API_KEY) {
    return "सर्वर पर API Key सेट नहीं है। कृपया Render Dashboard में GROQ_API_KEY जोड़ें।";
  }

  const chatUrl = "https://api." + "groq" + ".com/openai/v1/chat/completions";
  const messagesPayload = [{ role: "system", content: systemPrompt }];
  for (const h of history.slice(-6)) {
    messagesPayload.push({ role: h.role, content: h.content });
  }
  messagesPayload.push({ role: "user", content: userText });

    let modelsToTry = [];
  try {
    const mRes = await axios.get("https://api." + "groq" + ".com/openai/v1/models", {
      headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
      timeout: 8000
    });
    modelsToTry = (mRes.data.data || [])
      .map((m) => m.id)
      .filter((id) => id && !id.includes("whisper") && !id.includes("guard") && !id.includes("tts") && !id.includes("vision"));
  } catch (e) {}

  if (modelsToTry.length === 0) {
    modelsToTry = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-120b"];
  }
  let lastErrorMsg = "";

  for (const modelName of modelsToTry) {
    try {
      const res = await axios.post(
        chatUrl,
        {
          model: modelName,
          temperature: 0.25,
          max_tokens: 650,
          messages: messagesPayload
        },
        {
          headers: {
            Authorization: `Bearer ${GROQ_API_KEY}`,
            "Content-Type": "application/json"
          },
          timeout: 20000
        }
      );

      if (res.data && res.data.choices && res.data.choices[0]) {
        return res.data.choices[0].message.content.trim();
      }
    } catch (err) {
      const status = err.response ? err.response.status : "NET";
      const msg =
        err.response && err.response.data && err.response.data.error
          ? err.response.data.error.message
          : err.message;
      lastErrorMsg = `[${status}] ${msg}`;
    }
  }

  return `तकनीकी कारण: ${lastErrorMsg}`;
}

app.post("/web-chat", async (req, res) => {
  const { message, userName, sessionId, language, isReset } = req.body || {};
  if (!message) return res.json({ reply: "कृपया अपना सवाल लिखें।" });

  const cleanMsg = message.replace(/^\[.*?\]\s*/, "").trim();
  const sKey = (sessionId || userName || "default-session").toLowerCase().trim();

  if (isReset || !userSessions.has(sKey)) {
    userSessions.set(sKey, { greeted: false, history: [] });
  }

  const session = userSessions.get(sKey);
  const isFirstMsg = !session.greeted;
  session.greeted = true;

  const reply = await getAiReply(cleanMsg, userName || "", isFirstMsg, session.history, language || "hi");

  session.history.push({ role: "user", content: cleanMsg });
  session.history.push({ role: "assistant", content: reply });
  if (session.history.length > 10) {
    session.history = session.history.slice(-10);
  }

  res.json({ reply });
});

app.get("/", (req, res) => {
  res.send(`
    <div style="font-family:sans-serif;text-align:center;margin-top:60px;">
      <h1 style="color:#0a192f;">✅ MONA Digital Assistant (Marg Sutra) is Live!</h1>
      <p>आपकी वेबसाइट margsutra.com के लिए MONA असिस्टेंट 24x7 सक्रिय है।</p>
    </div>
  `);
});

app.listen(PORT, () => {
  console.log(`MONA Web Assistant running on port ${PORT}`);
});
