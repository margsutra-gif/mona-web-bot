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

  const baseUrl = "https://www." + "margsutra" + ".com";
  const pagesDict = {};

  try {
    const pagesFeedUrl = baseUrl + "/feeds/pages/default?alt=json&max-results=50";
    const feedRes = await axios.get(pagesFeedUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
      timeout: 10000
    });
    const entries = (feedRes.data && feedRes.data.feed && feedRes.data.feed.entry) || [];
    for (const entry of entries) {
      const title = (entry.title && entry.title.$t) || "Page";
      const rawHtml = (entry.content && entry.content.$t) || "";
      const cleanText = cleanHtml(rawHtml);
      let pageLink = baseUrl;
      if (entry.link && Array.isArray(entry.link)) {
        const alt = entry.link.find((l) => l.rel === "alternate");
        if (alt && alt.href) pageLink = alt.href;
      }
      if (cleanText) {
        pagesDict[pageLink] = `पेज शीर्षक: ${title}\n${cleanText}`;
      }
    }
  } catch (e) {
    console.log("Pages feed error:", e.message);
  }
  const backupPaths = [
    "/",
    "/p/courses-batches.html",
    "/p/contact-us.html",
    "/p/library-reading-room.html",
    "/p/scholarships.html",
    "/p/online-admissions.html",
    "/p/our-mission.html",
    "/p/our-vision.html",
    "/p/our-core-team.html",
    "/p/books.html",
    "/p/e-books.html"
  ];

  await Promise.all(
    backupPaths.map(async (path) => {
      const fullUrl = path === "/" ? baseUrl + "/" : baseUrl + path;
      if (pagesDict[fullUrl]) return;
      try {
        const res = await axios.get(fullUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          timeout: 9000
        });
        const text = cleanHtml(res.data);
        if (text && text.length > 40) {
          pagesDict[fullUrl] = text;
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

async function searchOutsideWeb(queryText) {
  try {
    const cleanQuery = `${queryText} Rajasthan India exam education academy`.trim();
    const searchUrl = "https://html." + "duckduckgo" + ".com/html/?q=" + encodeURIComponent(cleanQuery);
    const res = await axios.get(searchUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      },
      timeout: 7000
    });

    const snippets = [];
    const snippetRegex = /<a[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = snippetRegex.exec(res.data)) !== null && snippets.length < 3) {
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

async function getRelevantContext(userText) {
  const pages = await fetchMargSutraPages();

  if (Object.keys(pages).length === 0) {
    const ext = await searchOutsideWeb(userText);
    return `Marg Sutra (margsutra.com) - संचालक: Ram Bishnoi। सेवाएं: Academy, Smart Library, Publications, Scholarships।\n\n=== बाहरी वेब सर्च ===\n- ${ext}`;
  }

  const qLower = userText.toLowerCase();
  const topicKeywords = {
    "courses-batches": ["course", "batch", "class", "ras", "ssc", "कोर्स", "बैच", "कक्षा", "तैयारी", "करवाए", "पढ़ाया"],
    "contact-us": ["contact", "address", "location", "where", "office", "time", "timing", "phone", "call", "whatsapp", "संपर्क", "पता", "एड्रेस", "कहां", "कहाँ", "स्थान", "समय", "कार्यालय", "नंबर"],
    "library-reading-room": ["library", "reading", "wifi", "seat", "study", "लाइब्रेरी", "पुस्तकालय", "पढ़ाई", "सीट"],
    "scholarships": ["scholarship", "discount", "concession", "स्कॉलरशिप", "छात्रवृत्ति", "छूट"],
    "online-admissions": ["admission", "apply", "form", "register", "fee", "fees", "installment", "एडमिशन", "प्रवेश", "फॉर्म", "फीस", "किस्त"],
    "our-mission": ["mission", "aim", "goal", "मिशन", "उद्देश्य", "लक्ष्य"],
    "our-vision": ["vision", "विजन", "दृष्टि"],
    "our-core-team": ["team", "faculty", "teacher", "ram", "bishnoi", "founder", "director", "टीम", "शिक्षक", "संचालक", "राम", "बिश्नोई"],
    "books": ["book", "publication", "notes", "pdf", "test", "ebook", "किताब", "पुस्तक", "नोट्स", "टेस्ट", "ई-बुक"]
  };

  const matchedPages = [];
  const otherPages = [];

  for (const [url, content] of Object.entries(pages)) {
    let isMatch = false;
    for (const [slug, kws] of Object.entries(topicKeywords)) {
      if (url.toLowerCase().includes(slug)) {
        if (kws.some((kw) => qLower.includes(kw))) {
          isMatch = true;
        }
      }
    }
    if (isMatch) {
      matchedPages.push(`=== सटीक संबंधित पेज (${url}) ===\n${content}`);
    } else {
      otherPages.push(`=== अन्य पेज (${url}) ===\n${content.slice(0, 500)}`);
    }
  }

  let siteContext = [...matchedPages, ...otherPages].join("\n\n").slice(0, 4800);

  if (matchedPages.length === 0) {
    const outsideInfo = await searchOutsideWeb(userText);
    if (outsideInfo) {
      siteContext += `\n\n=== बाहरी शैक्षणिक सर्च जानकारी ===\n- ${outsideInfo}`;
    }
  }

  return siteContext;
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

  const systemPrompt = `तुम 'MONA' (मोना) हो — 'Marg Sutra' (मार्ग सूत्र, margsutra.com) की आधिकारिक, बुद्धिमान, विनम्र और सकारात्मक महिला (Female) डिजिटल असिस्टेंट। ${nameNote}

अत्यंत महत्वपूर्ण नियम:
0. स्त्रीलिंग नियम: तुम एक महिला सहायक हो, इसलिए हिंदी में हमेशा स्त्रीलिंग क्रियाओं ('बता सकती हूँ', 'करूँगी', 'दूँगी', 'हैं') का ही प्रयोग करो—कभी भी पुल्लिंग क्रिया मत लिखो।
1. पहली प्राथमिकता (margsutra.com का डेटा): यदि छात्र Marg Sutra के कोर्स, बैच, लाइब्रेरी, छात्रवृत्ति, किताबों या सेवाओं के बारे में पूछे, तो नीचे दिए गए 'Marg Sutra वेबसाइट डेटा' से हूबहू और सटीक जानकारी दो (अपनी तरफ से कोई नकली कोर्स जैसे BCA, B.Tech आदि मत जोड़ो)।
2. दूसरी प्राथमिकता (बाहरी सर्च व स्मार्ट उत्तर): यदि छात्र का सवाल ऐसा है जिसका उत्तर वेबसाइट डेटा में नहीं है (जैसे किसी परीक्षा की तैयारी, सिलेबस, सामान्य ज्ञान, पढ़ाई के टिप्स, या कोई अन्य जानकारी), तो कभी भी यह मत कहो कि "यह जानकारी वेबसाइट पर उपलब्ध नहीं है"। इसके बजाय नीचे दी गई 'बाहरी शैक्षणिक सर्च जानकारी' और अपने ज्ञान से एक बहुत ही अच्छा, सटीक और मददगार उत्तर दो।
3. यदि किसी आंतरिक चीज़ (जैसे फीस राशि या स्थान) का विवरण वेबसाइट पर नहीं लिखा हो: तो नकारात्मक वाक्य ("वेबसाइट पर उपलब्ध नहीं है") बोलने के बजाय सकारात्मक तरीके से बताओ कि Marg Sutra घड़साना (राजस्थान) से संचालित एक प्रमुख शैक्षणिक संस्थान है जहाँ ऑनलाइन व ऑफलाइन मार्गदर्शन उपलब्ध है, और ताज़ा बैच व फीस की सटीक जानकारी के लिए छात्र सीधे कॉल (74129-04731) या व्हाट्सएप (150-625-0029) पर जुड़ सकते हैं।
4. जो पूछा जाए, केवल वही बताओ: फालतू बातें मत जोड़ो।
5. ${langRule}
6. ${greetRule}
7. Ram Bishnoi के बारे में: यदि कोई 'Ram Bishnoi' (राम बिश्नोई) या संस्था के संचालक के बारे में पूछे, तो सम्मानजनक शब्दों में बताओ कि वे Marg Sutra के दूरदर्शी संस्थापक और संचालक हैं, जिन्होंने 'ज्ञान से सशक्तिकरण, जानकारी से बदलाव' के मिशन के साथ छात्रों को सही दिशा और सफलता का सूत्र दिया है।
8. साफ़ फॉर्मेटिंग: कभी भी Markdown टेबल (|---|), तारांकन (**) या हैश (#) चिह्न मत बनाओ। हमेशा सरल वाक्यों या नंबर (1, 2, 3) में साफ़ जवाब दो।

=== उपलब्ध जानकारी (Marg Sutra वेबसाइट डेटा + बाहरी सर्च) ===
${websiteContext}`;

  if (!GROQ_API_KEY) {
    return "सर्वर पर API Key सेट नहीं है। कृपया Render Dashboard में GROQ_API_KEY जोड़ें।";
  }

  const chatUrl = "https://api." + "groq" + ".com/openai/v1/chat/completions";
  const messagesPayload = [{ role: "system", content: systemPrompt }];
  for (const h of history.slice(-4)) {
    messagesPayload.push({ role: h.role, content: h.content });
  }
  messagesPayload.push({ role: "user", content: userText });

  const modelsToTry = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
  let lastErrorMsg = "";

  for (const modelName of modelsToTry) {
    try {
      const res = await axios.post(
        chatUrl,
        {
          model: modelName,
          temperature: 0.2,
          max_tokens: 600,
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
  if (session.history.length > 8) {
    session.history = session.history.slice(-8);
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
