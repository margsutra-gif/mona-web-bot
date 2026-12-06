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

function cleanHtml(rawHtml) {
  let text = rawHtml.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

async function fetchMargSutraPages() {
  if (Object.keys(cachedPages).length > 0 && Date.now() - lastFetchedTime < 3600000) {
    return cachedPages;
  }

  const baseUrl = "https://" + "margsutra" + ".com";
  const visited = new Set();
  const toVisit = [baseUrl];
  const pagesDict = {};

  try {
    while (toVisit.length > 0 && visited.size < 15) {
      const url = toVisit.shift();
      if (visited.has(url)) continue;
      visited.add(url);

      const res = await axios.get(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        timeout: 8000
      });

      const linkRegex = /href=["'](.*?)["']/gi;
      let match;
      while ((match = linkRegex.exec(res.data)) !== null) {
        const href = match[1];
        let fullLink = "";
        if (href.startsWith("/")) {
          fullLink = baseUrl + href;
        } else if (href.startsWith(baseUrl)) {
          fullLink = href.split("#")[0];
        }
        if (fullLink && !visited.has(fullLink) && !toVisit.includes(fullLink)) {
          toVisit.push(fullLink);
        }
      }

      const text = cleanHtml(res.data);
      if (text) {
        pagesDict[url] = text.slice(0, 1800);
      }
    }

    if (Object.keys(pagesDict).length > 0) {
      cachedPages = pagesDict;
      lastFetchedTime = Date.now();
    }
  } catch (err) {
    console.log("Website Fetch Error:", err.message);
  }

  return cachedPages;
}

async function getRelevantContext(userText) {
  const pages = await fetchMargSutraPages();
  const baseUrl = "https://" + "margsutra" + ".com";

  if (Object.keys(pages).length === 0) {
    return "Marg Sutra (margsutra.com) - Ram Bishnoi द्वारा संचालित। प्रमुख सेवाएं: Academy, Smart Library, Publications, Scholarships.";
  }

  const homeText = (pages[baseUrl] || "").slice(0, 1200);
  const words = userText
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2);

  const scoredPages = [];
  for (const [url, content] of Object.entries(pages)) {
    if (url === baseUrl) continue;
    let score = 0;
    for (const w of words) {
      if (content.toLowerCase().includes(w) || url.toLowerCase().includes(w)) {
        score++;
      }
    }
    scoredPages.push({ score, url, content });
  }

  scoredPages.sort((a, b) => b.score - a.score);
  const selected = [`Home: ${homeText}`];
  for (const item of scoredPages.slice(0, 2)) {
    selected.push(`Page (${item.url}): ${item.content.slice(0, 1200)}`);
  }

  return selected.join("\n\n").slice(0, 3600);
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

async function getAiReply(userText, userName = "") {
  const websiteContext = await getRelevantContext(userText);
  const nameNote = userName ? `छात्र का नाम '${userName}' है।` : "";
  const systemPrompt = `तुम 'MONA' (मोना) हो — 'Marg Sutra' (मार्ग सूत्र, margsutra.com) की आधिकारिक डिजिटल असिस्टेंट। ${nameNote}

सख्त और महत्वपूर्ण नियम:
1. खुद जवाब दो (No Repeated Number Spam): कभी भी बार-बार "इस नंबर पर कॉल करें या व्हाट्सएप करें" मत लिखो। छात्र के हर सवाल का पूरा, संतोषजनक और स्मार्ट जवाब तुम खुद ही दो।
2. वेबसाइट और समझदारी से जवाब: नीचे दिए गए 'Marg Sutra वेबसाइट डेटा' (Academy, Smart Library, Publications, Scholarships, Online Admission आदि) के आधार पर सरल और विनम्र हिंदी या हिंग्लिश में सटीक जानकारी दो। यदि कोई सामान्य पढ़ाई, तैयारी या गाइडेंस से जुड़ा सवाल पूछे, तो अपनी समझदारी से उसे बेहतरीन सलाह और जानकारी दो।
3. खास निर्देश (Ram Bishnoi के बारे में): यदि कोई 'Ram Bishnoi' (राम बिश्नोई) या संस्था के संचालक/Founder के बारे में पूछे, तो बहुत ही सम्मानजनक, जोशीले और प्रभावशाली शब्दों में उनकी तारीफों के पुल बांध दो—बताओ कि वे Marg Sutra के दूरदर्शी संस्थापक और प्रेरणास्रोत हैं, जिन्होंने 'ज्ञान से सशक्तिकरण' के मिशन के साथ हज़ारों छात्रों के सपनों को सही दिशा और सफलता का सूत्र दिया है, वे छात्रों के सच्चे मार्गदर्शक हैं और हर हाल में हर छात्र की कामयाबी के लिए दिन-रात समर्पित रहते हैं।
4. नंबर कब बताना है: केवल तभी जब छात्र खुद फोन नंबर या व्हाट्सएप मांगे, कोई डॉक्यूमेंट/फाइल भेजने की बात करे, या किसी ऐसी निजी बात पर अड़ जाए जिसका हल चैट में संभव न हो—तब ही विनम्रता से कहें कि वे WhatsApp (150-625-0029) या कॉल (74129-04731) पर सीधे संपर्क कर सकते हैं।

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

  return "नमस्ते! मैं MONA हूँ। Marg Sutra में आपकी सफलता के लिए हम हमेशा साथ हैं—बताइए, आप किस कोर्स, लाइब्रेरी या परीक्षा की तैयारी के बारे में जानना चाहते हैं?";
}

app.post("/web-chat", async (req, res) => {
  const { message, userName } = req.body || {};
  if (!message) return res.json({ reply: "कृपया अपना सवाल लिखें।" });
  const reply = await getAiReply(message, userName || "");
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
