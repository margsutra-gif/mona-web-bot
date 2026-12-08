const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

// Desktop और Mobile App (WebView) दोनों से रिक्वेस्ट स्वीकार करने के लिए CORS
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

// Blogger HTML से मुख्य सामग्री को साफ़-सुथरा निकालने का फंक्शन
function cleanHtml(rawHtml) {
  if (!rawHtml) return "";
  let targetHtml = rawHtml;
  const mainMatch =
    rawHtml.match(/<div[^>]*class=["'][^"']*(?:post-body|entry-content|main-inner)[^"']*["'][^>]*>([\s\S]*?)<!--\s*post-footer|class=["'][^"']*post-footer/i) ||
    rawHtml.match(/<main[^>]*>([\s\S]*?)<\/main>/i) ||
    rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);

  if (mainMatch && mainMatch[1]) {
    targetHtml = mainMatch[1];
  }

  let text = targetHtml.replace(/<(script|style|noscript|svg|header|nav|footer)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
  return text.replace(/\s+/g, " ").trim();
}

// margsutra.com के सभी पेजों और ताज़ा पोस्ट्स को फेच करना
async function fetchMargSutraPages() {
  if (Object.keys(cachedPages).length > 0 && Date.now() - lastFetchedTime < 900000) {
    return cachedPages;
  }

  const baseUrl = "https://margsutra.com";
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
          timeout: 9000
        });
        const text = cleanHtml(res.data);
        if (text && text.length > 60) {
          pagesDict[fullUrl] = text.slice(0, 4000);
        }
      } catch (e) {}
    })
  );

  // Blogger Feed से ताज़ा पोस्ट्स/अपडेट्स भी निकालना
  try {
    const feedRes = await axios.get(`${baseUrl}/feeds/posts/default?alt=json&max-results=15`, {
      timeout: 8000
    });
    const entries = (feedRes.data && feedRes.data.feed && feedRes.data.feed.entry) || [];
    entries.forEach((entry, idx) => {
      const title = (entry.title && entry.title.$t) || `Post ${idx + 1}`;
      const rawContent = (entry.content && entry.content.$t) || (entry.summary && entry.summary.$t) || "";
      const cleanPost = cleanHtml(rawContent);
      if (cleanPost) {
        pagesDict[`${baseUrl}/post-${idx + 1}`] = `शीर्षक: ${title} - ${cleanPost.slice(0, 2500)}`;
      }
    });
  } catch (e) {}

  if (Object.keys(pagesDict).length > 0) {
    cachedPages = pagesDict;
    lastFetchedTime = Date.now();
  }

  return cachedPages;
}
// बाहरी वेब सर्च (जब सवाल का जवाब वेबसाइट पर न मिले)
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

// वेबसाइट डेटा से सबसे सटीक पेज चुनना और ज़रूरत पड़ने पर बाहरी सर्च जोड़ना
async function getRelevantContext(userText) {
  const pages = await fetchMargSutraPages();
  const baseUrl = "https://margsutra.com";

  const fallbackInfo =
    "Marg Sutra (margsutra.com) - Ram Bishnoi द्वारा संचालित। स्थान: घड़साना (Gharsana), राजस्थान। प्रमुख सेवाएं: Academy (प्रतियोगी परीक्षाओं की तैयारी), Smart Library (हाई-स्पीड वाई-फाई व शांत वातावरण), Publications (पुस्तकें, ई-बुक्स, स्टडी नोट्स, टेस्ट सीरीज़), और Scholarships (होनहार छात्रों के लिए छात्रवृत्ति)। संपर्क: कॉल 74129-04731, व्हाट्सएप 150-625-0029, ईमेल Margsutrateam@gmail.com।";

  if (Object.keys(pages).length === 0) {
    const webRes = await searchAcademyWeb(userText);
    return `${fallbackInfo}\n\n=== बाहरी शैक्षणिक सर्च ===\n${webRes}`;
  }

  const qLower = userText.toLowerCase();
  const topicBoost = {
    "/p/courses-batches.html": ["course", "batch", "fee", "fees", "class", "ras", "reet", "patwar", "police", "cet", "ldc", "कोर्स", "बैच", "फीस", "कक्षा", "तैयारी"],
    "/p/online-admissions.html": ["admission", "apply", "form", "register", "challan", "installment", "एडमिशन", "प्रवेश", "फॉर्म", "चालान", "किस्त", "रजिस्ट्रेशन"],
    "/p/library-reading-room.html": ["library", "reading", "wifi", "seat", "study", "timing", "लाइब्रेरी", "पुस्तकालय", "पढ़ाई", "सीट", "वातावरण", "समय"],
    "/p/scholarships.html": ["scholarship", "mcm", "discount", "concession", "स्कॉलरशिप", "छात्रवृत्ति", "छूट"],
    "/p/contact-us.html": ["contact", "address", "phone", "call", "whatsapp", "email", "location", "gharsana", "संपर्क", "पता", "नंबर", "फ़ोन", "घड़साना", "कहाँ"],
    "/p/our-mission.html": ["mission", "aim", "goal", "मिशन", "उद्देश्य", "लक्ष्य"],
    "/p/our-vision.html": ["vision", "विजन", "दृष्टि"],
    "/p/our-core-team.html": ["team", "faculty", "teacher", "ram bishnoi", "टीम", "शिक्षक", "संचालक", "राम बिश्नोई"],
    "/p/academic-programs.html": ["program", "academic", "प्रोग्राम", "शैक्षणिक"],
    "/p/books.html": ["book", "publication", "notes", "pdf", "test", "ebook", "किताब", "पुस्तक", "नोट्स", "टेस्ट", "ई-बुक"]
  };

  const words = qLower.split(/\s+/).filter((w) => w.length > 1);
  const scoredPages = [];

  for (const [url, content] of Object.entries(pages)) {
    if (url === baseUrl) continue;
    let score = 0;

    for (const [pathKey, keywords] of Object.entries(topicBoost)) {
      if (url.endsWith(pathKey)) {
        for (const kw of keywords) {
          if (qLower.includes(kw)) score += 6;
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

  const selected = [`Home (${baseUrl}): ${homeText}`];
  let topScore = scoredPages.length > 0 ? scoredPages[0].score : 0;

  for (const item of scoredPages.slice(0, 3)) {
    if (item.content) {
      selected.push(`Page (${item.url}): ${item.content.slice(0, 2800)}`);
    }
  }

  let finalContext = selected.join("\n\n").slice(0, 9000);

  // यदि वेबसाइट पर सीधे मैच कम मिले (score < 4), तो बाहरी शैक्षणिक सर्च भी जोड़ें
  if (topScore < 4) {
    const externalInfo = await searchAcademyWeb(userText);
    if (externalInfo) {
      finalContext += `\n\n=== बाहरी शैक्षणिक सर्च जानकारी (यदि वेबसाइट पर उत्तर न मिले तो इसका उपयोग करें) ===\n- ${externalInfo}`;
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
    for (const pref of ["llama-3.3", "qwen", "gemma", "llama-3.1", "llama3"]) {
      const found = available.find(
        (id) =>
          id.toLowerCase().includes(pref) &&
          !id.toLowerCase().includes("guard") &&
          !id.toLowerCase().includes("whisper")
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
    : "सख्त नियम: बातचीत पहले ही शुरू हो चुकी है। अब दोबारा 'नमस्ते', 'नमस्कार', 'स्वागत है', 'Hello' या कोई भी अभिवादन बिल्कुल मत लिखो—सीधे सवाल का टू-द-पॉइंट उत्तर दो।";

  const langRule =
    lang === "en"
      ? "Language Rule: Reply strictly in clear, natural English only."
      : "भाषा व लिपि नियम: यदि छात्र ने English में सवाल पूछा है या English चुनी है तो English में उत्तर दें, अन्यथा केवल शुद्ध देवनागरी हिंदी लिपि का प्रयोग करें (हिंग्लिश मत लिखें)।";

  const systemPrompt = `तुम 'MONA' (मोना) हो — 'Marg Sutra' (मार्ग सूत्र, margsutra.com) की आधिकारिक स्मार्ट और विनम्र महिला (Female) डिजिटल असिस्टेंट। ${nameNote}

अति-महत्वपूर्ण नियम:
0. स्त्रीलिंग नियम (सख्त): तुम एक महिला (Female) सहायक हो, इसलिए हिंदी में हमेशा स्त्रीलिंग क्रियाओं (जैसे 'बता सकती हूँ', 'करूँगी', 'दूँगी', 'जानती हूँ') का ही प्रयोग करो—कभी भी पुल्लिंग क्रिया मत लिखो।
1. ${langRule}
2. ${greetRule}
3. पहली प्राथमिकता (Marg Sutra वेबसाइट डेटा): सबसे पहले नीचे दिए गए 'Marg Sutra वेबसाइट डेटा' को ध्यान से पढ़कर उसी के आधार पर सटीक उत्तर दो।
4. दूसरी प्राथमिकता (बाहरी शैक्षणिक सर्च): यदि छात्र का सवाल ऐसा है जिसका उत्तर वेबसाइट के पेजों पर नहीं है (जैसे किसी सरकारी भर्ती, परीक्षा सिलेबस, शैक्षणिक विषय या सामान्य ज्ञान से जुड़ा प्रश्न), तो नीचे दी गई 'बाहरी शैक्षणिक सर्च जानकारी' और अपने शैक्षणिक ज्ञान का उपयोग करके सटीक व उपयोगी उत्तर दो। उत्तर को हमेशा छात्रों और एकेडमी की तैयारी के संदर्भ में रखो।
5. खास निर्देश (Ram Bishnoi के बारे में): यदि कोई 'Ram Bishnoi' (राम बिश्नोई) या संस्था के संचालक/Founder के बारे में पूछे, तो बहुत सम्मानजनक और प्रभावशाली शब्दों में बताओ कि वे Marg Sutra के दूरदर्शी संस्थापक और प्रेरणास्रोत हैं, जिन्होंने 'ज्ञान से सशक्तिकरण' के मिशन के साथ छात्रों के सपनों को सही दिशा और सफलता का सूत्र दिया है।
6. नंबर केवल ज़रूरत पर: पहले 3 सवालों में अनावश्यक रूप से फोन नंबर मत लिखो। जब छात्र संपर्क, एडमिशन कॉल या व्हाट्सएप पूछे, तभी यह लिखें: "आप सीधे कॉल के लिए 74129-04731 या व्हाट्सएप पर जुड़ने के लिए 150-625-0029 पर संपर्क कर सकते हैं।"
7. साफ़ फॉर्मेटिंग: अनावश्यक तारांकन (**) या हैश (#) चिह्न मत लगाओ ताकि टेक्स्ट और वॉइस दोनों साफ़ रहें।

=== उपलब्ध जानकारी (वेबसाइट डेटा + बाहरी सर्च) ===
${websiteContext}`;

  if (!GROQ_API_KEY) {
    return "सर्वर पर API Key सेट नहीं है। कृपया Render Dashboard में GROQ_API_KEY जोड़ें।";
  }

  try {
    const bestModel = await getBestGroqModel();
    const chatUrl = "https://api." + "groq" + ".com/openai/v1/chat/completions";

    const messagesPayload = [{ role: "system", content: systemPrompt }];
    for (const h of history.slice(-6)) {
      messagesPayload.push({ role: h.role, content: h.content });
    }
    messagesPayload.push({ role: "user", content: userText });

    const res = await axios.post(
      chatUrl,
      {
        model: bestModel,
        temperature: 0.3,
        max_tokens: 650,
        messages: messagesPayload
      },
      {
        headers: {
          Authorization: `Bearer ${GROQ_API_KEY}`,
          "Content-Type": "application/json"
        },
        timeout: 22000
      }
    );

    if (res.data && res.data.choices && res.data.choices[0]) {
      return res.data.choices[0].message.content.trim();
    }
  } catch (err) {
    console.log("Groq Error:", err.response ? err.response.data : err.message);
  }

  return "क्षमा करें, अभी सर्वर पर थोड़ा व्यस्तता है। कृपया अपना सवाल एक बार फिर से पूछें, मैं तुरंत आपकी सहायता करूँगी।";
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
