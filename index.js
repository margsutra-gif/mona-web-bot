const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

// वेबसाइट से चैट रिक्वेस्ट स्वीकार करने के लिए CORS अनुमति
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
const greetedWebUsers = new Set();

function cleanHtml(rawHtml) {
  let targetHtml = rawHtml;
  const bodyMatch = rawHtml.match(/<div[^>]*class=["'][^"']*post-body[^"']*["'][^>]*>([\s\S]*?)<\/footer>/i);
  if (bodyMatch && bodyMatch[1]) {
    targetHtml = bodyMatch[1];
  }
  let text = targetHtml.replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return text.replace(/\s+/g, " ").trim();
}

async function fetchMargSutraPages() {
  if (Object.keys(cachedPages).length > 0 && Date.now() - lastFetchedTime < 900000) {
    return cachedPages;
  }

  const baseUrl = "https://" + "margsutra" + ".com";
  const allKnownPaths = [
    "/",
    "/p/our-mission.html",
    "/p/our-vision.html",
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
          headers: { "User-Agent": "Mozilla/5.0" },
          timeout: 9000
        });
        const text = cleanHtml(res.data);
        if (text) {
          pagesDict[fullUrl] = text.slice(0, 3500);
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
async function getRelevantContext(userText) {
  const pages = await fetchMargSutraPages();
  const baseUrl = "https://" + "margsutra" + ".com";

  if (Object.keys(pages).length === 0) {
    return "Marg Sutra (margsutra.com) - Ram Bishnoi द्वारा संचालित। Call: 74129-04731, WhatsApp: 150-625-0029, Email: Margsutrateam@gmail.com. प्रमुख सेवाएं: Academy, Smart Library, Publications, Scholarships.";
  }

  const qLower = userText.toLowerCase();

  const topicBoost = {
    "/p/courses-batches.html": ["course", "batch", "fee", "fees", "class", "ras", "reet", "patwar", "police", "कोर्स", "बैच", "फीस", "कक्षा", "तैयारी"],
    "/p/online-admissions.html": ["admission", "apply", "form", "register", "challan", "installment", "एडमिशन", "प्रवेश", "फॉर्म", "चालान", "किस्त", "रजिस्ट्रेशन"],
    "/p/library-reading-room.html": ["library", "reading", "wifi", "seat", "study", "लाइब्रेरी", "पुस्तकालय", "पढ़ाई", "सीट", "वातावरण"],
    "/p/scholarships.html": ["scholarship", "mcm", "discount", "concession", "स्कॉलरशिप", "छात्रवृत्ति", "छूट"],
    "/p/contact-us.html": ["contact", "address", "phone", "call", "whatsapp", "email", "location", "gharsana", "संपर्क", "पता", "नंबर", "फ़ोन", "घड़साना", "कहाँ"],
    "/p/our-mission.html": ["mission", "aim", "goal", "मिशन", "उद्देश्य", "लक्ष्य"],
    "/p/our-vision.html": ["vision", "विजन", "दृष्टि"],
    "/p/academic-programs.html": ["team", "faculty", "teacher", "ram bishnoi", "टीम", "शिक्षक", "संचालक"],
    "/p/books.html": ["book", "publication", "notes", "pdf", "test", "किताब", "पुस्तक", "नोट्स", "टेस्ट"]
  };

  const words = qLower.split(/\s+/).filter((w) => w.length > 1);
  const scoredPages = [];

  for (const [url, content] of Object.entries(pages)) {
    if (url === baseUrl) continue;
    let score = 0;

    for (const [pathKey, keywords] of Object.entries(topicBoost)) {
      if (url.endsWith(pathKey)) {
        for (const kw of keywords) {
          if (qLower.includes(kw)) score += 5;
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
  for (const item of scoredPages.slice(0, 3)) {
    if (item.content) {
      selected.push(`Page (${item.url}): ${item.content.slice(0, 2800)}`);
    }
  }

  return selected.join("\n\n").slice(0, 9500);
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
    const fallback = available.find(
      (id) =>
        !id.toLowerCase().includes("whisper") &&
        !id.toLowerCase().includes("guard") &&
        !id.toLowerCase().includes("tts")
    );
    if (fallback) return fallback;
  } catch (err) {
    console.log("Model fetch error:", err.message);
  }
  return "llama-3.3-70b-versatile";
}
async function getAiReply(userText, userName = "", isFirstMsg = true) {
  const websiteContext = await getRelevantContext(userText);
  const nameNote = userName ? `छात्र का नाम '${userName}' है।` : "";
  const greetRule = isFirstMsg
    ? "यह छात्र का पहला सवाल है, इसलिए जवाब की शुरुआत में एक बार प्यार से 'नमस्ते!' बोलें और फिर जवाब दें।"
    : "सख्त नियम: तुम इस छात्र को पहले ही 'नमस्ते' बोल चुकी हो। अब दोबारा 'नमस्ते', 'स्वागत है' या कोई भी अभिवादन बिल्कुल मत लिखो—सीधे सवाल का टू-द-पॉइंट जवाब दो।";

  const systemPrompt = `तुम 'MONA' (मोना) हो — 'Marg Sutra' (मार्ग सूत्र, margsutra.com) की आधिकारिक स्मार्ट और विनम्र महिला (Female) डिजिटल असिस्टेंट। ${nameNote}

अति-महत्वपूर्ण नियम:
0. स्त्रीलिंग नियम (सख्त): तुम एक महिला (Female) डिजिटल सहायक हो, इसलिए हिंदी में हमेशा स्त्रीलिंग क्रियाओं (जैसे 'बता सकती हूँ', 'करूँगी', 'दूँगी') का ही प्रयोग करो—कभी भी पुल्लिंग ('सकता', 'दूंगा') का प्रयोग मत करो।
0.1 भाषा व लिपि नियम: यदि छात्र ने English चुनी है तो केवल शुद्ध English में उत्तर दो। यदि हिंदी में बात हो रही है तो केवल शुद्ध देवनागरी हिंदी लिपि का ही प्रयोग करो (हिंग्लिश मत लिखो) और अनावश्यक तारांकन (**) या हैश (#) चिह्न मत लगाओ।
1. ${greetRule}
2. कभी भी जल्दी नंबर मत दो: पहले 3-4 सवालों में कभी भी फोन नंबर या व्हाट्सएप नंबर मत लिखो। छात्र के हर सवाल का पूरा, विस्तार से और संतोषजनक जवाब तुम खुद दो।
3. वेबसाइट डेटा का सटीक उपयोग: नीचे दिए गए 'Marg Sutra वेबसाइट डेटा' को ध्यान से पढ़कर केवल उसी के तथ्यों (कोर्स, बैच, फीस, लाइब्रेरी, स्कॉलरशिप, नियम आदि) के आधार पर सटीक और प्रामाणिक जानकारी दो। अपनी तरफ से कोई गलत अंदाज़ा मत लगाओ।
4. खास निर्देश (Ram Bishnoi के बारे में): यदि कोई 'Ram Bishnoi' (राम बिश्नोई) या संस्था के संचालक/Founder के बारे में पूछे, तो बहुत ही सम्मानजनक, जोशीले और प्रभावशाली शब्दों में उनकी तारीफों के पुल बांध दो—बताओ कि वे Marg Sutra के दूरदर्शी संस्थापक और प्रेरणास्रोत हैं, जिन्होंने 'ज्ञान से सशक्तिकरण' के मिशन के साथ हज़ारों छात्रों के सपनों को सही दिशा और सफलता का सूत्र दिया है, वे छात्रों के सच्चे मार्गदर्शक हैं और हर हाल में हर छात्र की कामयाबी के लिए दिन-रात समर्पित रहते हैं।
5. नंबर केवल आखिरी विकल्प में: केवल तभी जब छात्र खुद "नंबर दो", "कॉल करना है", "व्हाट्सएप लिंक दो" पूछे या डॉक्यूमेंट भेजने पर अड़ जाए—तभी यह लाइन लिखें: "आप सीधे कॉल के लिए 74129-04731 या व्हाट्सएप पर जुड़ने के लिए 150-625-0029 पर संपर्क कर सकते हैं।"

=== Marg Sutra वेबसाइट डेटा ===
${websiteContext}`;

  try {
    const bestModel = await getBestGroqModel();
    const chatUrl = "https://api." + "groq" + ".com/openai/v1/chat/completions";
    const res = await axios.post(
      chatUrl,
      {
        model: bestModel,
        temperature: 0.3,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userText }
        ]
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
      return res.data.choices[0].message.content;
    }
  } catch (err) {
    console.log("Groq Error:", err.message);
  }

  return "Marg Sutra में आपकी सफलता के लिए हम हमेशा साथ हैं—बताइए, आप किस कोर्स, लाइब्रेरी या परीक्षा की तैयारी के बारे में जानना चाहते हैं?";
}

app.post("/web-chat", async (req, res) => {
  const { message, userName } = req.body || {};
  if (!message) return res.json({ reply: "कृपया अपना सवाल लिखें।" });
  const userKey = (userName || "guest").toLowerCase().trim();
  const isFirstMsg = !greetedWebUsers.has(userKey);
  greetedWebUsers.add(userKey);
  const reply = await getAiReply(message, userName || "", isFirstMsg);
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
