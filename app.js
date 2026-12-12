// ============================================================================
// CẤU HÌNH GOOGLE SHEETS (ĐÃ GẮN SẴN FILE LERNEN DEUTSCH - TAB A1)
// ============================================================================
const SHEET_ID = "1HfkTVyow-pBYq5V4AzXurkSMwSjN9cwbz62hKZy3JZg";
const SHEET_GID = "1542166450";

// Dùng export CSV gốc của Google Sheets (giữ nguyên toàn bộ 1.600+ dòng & ô gộp)
// và dự phòng sang gviz endpoint nếu cần
const CSV_URLS = [
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`,
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&headers=1&gid=${SHEET_GID}`
];
const STORAGE_KEY = "deutsch_flashcards_progress_v1";

// Trạng thái ứng dụng
let allCards = [];
let filteredCards = [];
let currentIndex = 0;
let currentView = "flashcard"; // "flashcard" | "typing"
let typingChecked = false;
let hintStep = 0;
let progressMap = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
const imageCache = new Map();

// Tham chiếu DOM
const elMode = document.getElementById("mode-select");
const elKapitelGroup = document.getElementById("kapitel-group");
const elKapitel = document.getElementById("kapitel-select");
const elTopic = document.getElementById("topic-select");
const elPos = document.getElementById("pos-select");
const elSearch = document.getElementById("search-input");
const elCard = document.getElementById("flashcard");

const elFlashcardStage = document.getElementById("flashcard-stage");
const elTypingStage = document.getElementById("typing-stage");
const elTabFlashcard = document.getElementById("tab-flashcard");
const elTabTyping = document.getElementById("tab-typing");
const elTypingInput = document.getElementById("typing-input");
const elTypingFeedback = document.getElementById("typing-feedback");

// ============================================================================
// 1. PARSER CSV CHUẨN RFC-4180 + XỬ LÝ Ô GỘP (MERGED CELLS)
// ============================================================================
function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        cell += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ",") {
        row.push(cell.trim());
        cell = "";
      } else if (char === "\r" && nextChar === "\n") {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
        i++;
      } else if (char === "\n" || char === "\r") {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = "";
      } else {
        cell += char;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

function cleanLabel(str) {
  return (str || "").replace(/\s+/g, " ").trim();
}

function isKapitelHeader(str) {
  return /^kapitel\b/i.test(cleanLabel(str));
}

function transformSheetRows(rows) {
  const cards = [];
  let currentKapitel = "KAPITEL 01";
  let currentTopic = "CHUNG";

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 5) continue;

    const colA = cleanLabel(r[0]);
    const colB = cleanLabel(r[1]);
    const colC = cleanLabel(r[2]);

    // 1. Nhận diện Kapitel ở cột A, hoặc nếu người dùng đặt tiêu đề KAPITEL ở cột B / cột C
    if (colA) {
      currentKapitel = colA.toUpperCase().startsWith("KAPITEL") ? colA.toUpperCase() : colA;
      if (!colB) currentTopic = "CHUNG";
    } else if (isKapitelHeader(colB)) {
      currentKapitel = colB.toUpperCase();
      currentTopic = "CHUNG";
    } else if (isKapitelHeader(colC)) {
      currentKapitel = colC.toUpperCase();
      currentTopic = "CHUNG";
    }

    // 2. Nhận diện Chủ đề ở cột B (bỏ qua nếu cột B chính là tên Kapitel hoặc chữ STT)
    if (colB && !isKapitelHeader(colB) && colB.toUpperCase() !== "STT") {
      currentTopic = colB;
    }

    const article = cleanLabel(r[3]);
    const word = cleanLabel(r[4]);
    const plural = cleanLabel(r[5]);
    const ipaRaw = cleanLabel(r[7]);
    const wortart = cleanLabel(r[8]);
    const example = cleanLabel(r[9]);
    const meaningAI = cleanLabel(r[10]);
    const meaning = cleanLabel(r[11]);
    const customImage = cleanLabel(r[17]);

    // Bỏ qua dòng tiêu đề lặp lại hoặc dòng chưa nhập từ vựng
    if (!word || word === "Neue" || word === "Từ mới") continue;

    const ipa = ipaRaw.toLowerCase().includes("lỗi") ? "" : ipaRaw;
    const id = `${currentKapitel}__${article}__${word}`;

    cards.push({
      id,
      kapitel: currentKapitel,
      topic: currentTopic,
      article,
      word,
      plural,
      ipa,
      wortart,
      example,
      meaning: meaning || meaningAI || "(Chưa có nghĩa)",
      meaningAI: meaning && meaningAI && meaning !== meaningAI ? meaningAI : "",
      customImage
    });
  }

  return cards;
}

// ============================================================================
// 2. CHUYỂN ĐỔI CHẾ ĐỘ LẬT THẺ / GÕ KIỂM TRA
// ============================================================================
function switchView(view) {
  currentView = view;
  elTabFlashcard.classList.toggle("active", view === "flashcard");
  elTabTyping.classList.toggle("active", view === "typing");

  elFlashcardStage.classList.toggle("hidden", view !== "flashcard");
  elTypingStage.classList.toggle("hidden", view !== "typing");

  renderCard();
}

elTabFlashcard.addEventListener("click", () => switchView("flashcard"));
elTabTyping.addEventListener("click", () => switchView("typing"));

// ============================================================================
// 3. BỘ LỌC THEO KAPITEL / CHỦ ĐỀ / TỪ LOẠI
// ============================================================================
function populateFilters() {
  const kapitels = [...new Set(allCards.map(c => c.kapitel))];
  elKapitel.innerHTML = `<option value="ALL">Tất cả Kapitel (${kapitels.length})</option>`;
  kapitels.forEach(k => {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = k;
    elKapitel.appendChild(opt);
  });

  updateTopicOptions();
}

function updateTopicOptions() {
  const mode = elMode.value;
  const selectedKapitel = elKapitel.value;

  const source = (mode === "kapitel" && selectedKapitel !== "ALL")
    ? allCards.filter(c => c.kapitel === selectedKapitel)
    : allCards;

  const topics = [...new Set(source.map(c => c.topic))];
  const prevTopic = elTopic.value;

  elTopic.innerHTML = `<option value="ALL">Tất cả chủ đề (${topics.length})</option>`;
  topics.forEach(t => {
    const opt = document.createElement("option");
    opt.value = t;
    opt.textContent = t;
    elTopic.appendChild(opt);
  });

  if (topics.includes(prevTopic)) {
    elTopic.value = prevTopic;
  }
}

function applyFilters() {
  const mode = elMode.value;
  const kapitel = elKapitel.value;
  const topic = elTopic.value;
  const pos = elPos.value;
  const keyword = elSearch.value.trim().toLowerCase();

  elKapitelGroup.style.display = mode === "topic" ? "none" : "flex";

  filteredCards = allCards.filter(card => {
    if (mode === "review" && progressMap[card.id] !== "again") return false;
    if (mode !== "topic" && kapitel !== "ALL" && card.kapitel !== kapitel) return false;
    if (topic !== "ALL" && card.topic !== topic) return false;

    if (pos !== "ALL") {
      if (pos === "OTHER") {
        if (["Nomen", "Verb", "Adj", "Adv"].includes(card.wortart)) return false;
      } else if (card.wortart !== pos) {
        return false;
      }
    }

    if (keyword) {
      const hay = `${card.article} ${card.word} ${card.meaning} ${card.meaningAI}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }

    return true;
  });

  currentIndex = 0;
  renderCard();
}

// ============================================================================
// 4. HIỂN THỊ THẺ, PHÂN MÀU GIỚI/ĐỘNG TỪ & ẢNH MINH HỌA
// ============================================================================
function getCardThemeClass(card) {
  const art = card.article.toLowerCase();
  if (art === "der") return "theme-der";
  if (art === "die") return "theme-die";
  if (art === "das") return "theme-das";
  if (art.includes("/")) return "theme-dual";
  if (card.wortart === "Verb") return "theme-verb";
  return "theme-other";
}

function getWordColorClass(card) {
  const art = card.article.toLowerCase();
  if (art === "der") return "color-der";
  if (art === "die") return "color-die";
  if (art === "das") return "color-das";
  if (art.includes("/")) return "color-dual";
  if (card.wortart === "Verb") return "color-verb";
  return "color-other";
}

function highlightWordInExample(example, word) {
  if (!example) return "Chưa có câu ví dụ.";
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  return example.replace(regex, "<mark>$1</mark>");
}

async function fetchWikiImage(card) {
  if (card.customImage) return card.customImage;
  if (imageCache.has(card.id)) return imageCache.get(card.id);

  const skipPos = ["Pronomen", "Adv", "Thán từ"];
  if (skipPos.includes(card.wortart) || card.word.length < 3) {
    imageCache.set(card.id, null);
    return null;
  }

  try {
    const query = card.word.replace(/^(sich)\s+/i, "").trim();
    const url = `https://de.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(query)}&prop=pageimages&format=json&pithumbsize=400&origin=*&redirects=1`;
    const res = await fetch(url);
    const data = await res.json();
    const pages = data?.query?.pages || {};
    const firstPage = Object.values(pages)[0];
    const thumb = firstPage?.thumbnail?.source || null;
    imageCache.set(card.id, thumb);
    return thumb;
  } catch {
    imageCache.set(card.id, null);
    return null;
  }
}

async function renderCard() {
  elCard.classList.remove("is-flipped");

  const total = filteredCards.length;
  const knownCount = filteredCards.filter(c => progressMap[c.id] === "known").length;
  document.getElementById("card-counter").textContent = total ? `Thẻ ${currentIndex + 1} / ${total}` : "0 / 0";
  document.getElementById("mastered-counter").textContent = `Đã thuộc: ${knownCount} / ${total}`;
  document.getElementById("progress-fill").style.width = total ? `${((currentIndex + 1) / total) * 100}%` : "0%";

  elCard.className = "flashcard";

  if (!total) {
    document.getElementById("front-article").textContent = "";
    document.getElementById("front-word").textContent = "Không có thẻ phù hợp";
    document.getElementById("front-plural").textContent = "Hãy thử đổi bộ lọc Kapitel hoặc Chủ đề";
    document.getElementById("front-ipa").textContent = "";
    document.getElementById("type-meaning").textContent = "Không có thẻ phù hợp";
    return;
  }

  const card = filteredCards[currentIndex];
  elCard.classList.add(getCardThemeClass(card));

  // --- Cập nhật Mặt Lật Thẻ ---
  document.getElementById("front-kapitel").textContent = card.kapitel;
  document.getElementById("front-topic").textContent = card.topic;
  document.getElementById("front-pos").textContent = card.wortart || "Từ vựng";
  document.getElementById("front-article").textContent = card.article;
  document.getElementById("front-word").textContent = card.word;
  document.getElementById("front-plural").textContent = card.plural ? `Số nhiều: ${card.plural}` : "";
  document.getElementById("front-ipa").textContent = card.ipa ? `[ ${card.ipa} ]` : "";

  document.getElementById("back-word-mini").textContent = `${card.article ? card.article + " " : ""}${card.word}`;
  document.getElementById("back-pos").textContent = card.wortart || "Từ vựng";
  document.getElementById("back-meaning").textContent = card.meaning;
  document.getElementById("back-meaning-ai").textContent = card.meaningAI ? `Gợi ý AI: ${card.meaningAI}` : "";
  document.getElementById("back-example").innerHTML = highlightWordInExample(card.example, card.word);

  // --- Cập nhật Mặt Gõ Kiểm Tra ---
  typingChecked = false;
  hintStep = 0;
  document.getElementById("type-kapitel").textContent = card.kapitel;
  document.getElementById("type-topic").textContent = card.topic;
  document.getElementById("type-pos").textContent = card.wortart || "Từ vựng";
  document.getElementById("type-meaning").textContent = card.meaning;
  document.getElementById("type-meaning-ai").textContent = card.meaningAI ? `Gợi ý thêm: ${card.meaningAI}` : "";
  document.getElementById("type-plural-hint").textContent =
    card.wortart === "Nomen" && card.plural ? `Dạng số nhiều: ${card.plural}` : "";

  elTypingInput.value = "";
  elTypingInput.className = "";
  elTypingInput.placeholder = card.article
    ? "Gõ mạo từ + danh từ (VD: der Name)..."
    : "Gõ từ hoặc cụm từ tiếng Đức...";
  elTypingFeedback.classList.add("hidden");

  if (currentView === "typing") {
    setTimeout(() => elTypingInput.focus(), 50);
  }

  // Tải ảnh minh họa nếu có
  const imgBox = document.getElementById("image-box");
  const imgEl = document.getElementById("card-image");
  imgBox.classList.add("hidden");

  const imgUrl = await fetchWikiImage(card);
  if (imgUrl && filteredCards[currentIndex]?.id === card.id) {
    imgEl.src = imgUrl;
    imgBox.classList.remove("hidden");
  }
}

// ============================================================================
// 5. LOGIC CHẤM ĐIỂM MẶT GÕ KIỂM TRA
// ============================================================================
function normalizeSpaces(str) {
  return str.trim().replace(/\s+/g, " ");
}

function getAcceptedAnswers(card) {
  const word = normalizeSpaces(card.word);
  if (!card.article) return [word];

  const articles = card.article.split("/").map(a => a.trim()).filter(Boolean);
  const list = articles.map(a => `${a} ${word}`);
  list.push(`${card.article} ${word}`);
  return [...new Set(list)];
}

function showTypingFeedback(statusType, titleText, userTyped, card, autoMark) {
  typingChecked = true;

  elTypingInput.classList.remove("input-correct", "input-warn", "input-wrong");
  elTypingFeedback.classList.remove("hidden", "fb-correct", "fb-warn", "fb-wrong");

  if (statusType === "correct") {
    elTypingInput.classList.add("input-correct");
    elTypingFeedback.classList.add("fb-correct");
  } else if (statusType === "warn") {
    elTypingInput.classList.add("input-warn");
    elTypingFeedback.classList.add("fb-warn");
  } else {
    elTypingInput.classList.add("input-wrong");
    elTypingFeedback.classList.add("fb-wrong");
  }

  document.getElementById("feedback-status").textContent = titleText;

  const fullCorrect = card.article ? `${card.article} ${card.word}` : card.word;
  const elCorrectWord = document.getElementById("feedback-correct-word");
  elCorrectWord.textContent = fullCorrect;
  elCorrectWord.className = `feedback-correct-word ${getWordColorClass(card)}`;

  document.getElementById("feedback-ipa").textContent = card.ipa ? `[ ${card.ipa} ]` : "";
  document.getElementById("feedback-user-typed").textContent = userTyped
    ? `Bạn đã gõ: "${userTyped}"`
    : "Bạn chưa nhập đáp án.";
  document.getElementById("feedback-example").textContent = card.example
    ? `Ví dụ: ${card.example}`
    : "";

  const speakPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(speakPhrase, 1.0);

  if (autoMark) {
    progressMap[card.id] = autoMark;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progressMap));
    const total = filteredCards.length;
    const knownCount = filteredCards.filter(c => progressMap[c.id] === "known").length;
    document.getElementById("mastered-counter").textContent = `Đã thuộc: ${knownCount} / ${total}`;
  }
}

function checkTypingAnswer() {
  const card = filteredCards[currentIndex];
  if (!card) return;

  const userRaw = normalizeSpaces(elTypingInput.value);
  const accepted = getAcceptedAnswers(card);
  const wordOnly = normalizeSpaces(card.word);

  if (accepted.includes(userRaw)) {
    showTypingFeedback("correct", "✅ Chính xác hoàn toàn! Đã lưu vào mục Đã thuộc.", userRaw, card, "known");
    return;
  }

  if (accepted.some(ans => ans.toLowerCase() === userRaw.toLowerCase())) {
    const msg = card.wortart === "Nomen"
      ? "⚠️ Đúng từ, nhưng danh từ tiếng Đức bắt buộc phải viết hoa chữ cái đầu!"
      : "⚠️ Đúng từ, nhưng chưa chuẩn viết hoa/thường.";
    showTypingFeedback("warn", msg, userRaw, card, "again");
    return;
  }

  if (card.article && userRaw.toLowerCase() === wordOnly.toLowerCase()) {
    showTypingFeedback(
      "warn",
      `⚠️ Đúng từ "${card.word}" nhưng bạn thiếu mạo từ (${card.article})!`,
      userRaw,
      card,
      "again"
    );
    return;
  }

  showTypingFeedback(
    "wrong",
    "❌ Chưa chính xác — Thẻ đã được đưa vào danh sách Cần ôn lại.",
    userRaw,
    card,
    "again"
  );
}

document.getElementById("btn-check-answer").addEventListener("click", () => {
  if (!typingChecked) {
    checkTypingAnswer();
  } else {
    document.getElementById("btn-next").click();
  }
});

elTypingInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (!typingChecked) {
      checkTypingAnswer();
    } else {
      document.getElementById("btn-next").click();
    }
  }
});

document.querySelectorAll(".umlaut-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const ch = btn.dataset.char;
    const start = elTypingInput.selectionStart ?? elTypingInput.value.length;
    const end = elTypingInput.selectionEnd ?? elTypingInput.value.length;
    const val = elTypingInput.value;
    elTypingInput.value = val.slice(0, start) + ch + val.slice(end);
    elTypingInput.focus();
    elTypingInput.setSelectionRange(start + ch.length, start + ch.length);
  });
});

document.getElementById("btn-type-listen").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const speakPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(speakPhrase, 0.9);
  elTypingInput.focus();
});

document.getElementById("btn-type-hint").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const fullTarget = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  hintStep = Math.min(hintStep + 2, fullTarget.length);
  elTypingInput.value = fullTarget.slice(0, hintStep);
  elTypingInput.focus();
});

document.getElementById("btn-type-reveal").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  showTypingFeedback("wrong", "👁️ Đã hiện đáp án (Đánh dấu Cần ôn lại)", normalizeSpaces(elTypingInput.value), card, "again");
});

document.getElementById("btn-feedback-speak").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const speakPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(speakPhrase, 1.0);
});

// ============================================================================
// 6. PHÁT ÂM TIẾNG ĐỨC (WEB SPEECH API)
// ============================================================================
function speakGerman(text, rate = 1.0) {
  if (!("speechSynthesis" in window) || !text) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "de-DE";
  utterance.rate = rate;

  const voices = window.speechSynthesis.getVoices();
  const deVoice = voices.find(v => v.lang.startsWith("de"));
  if (deVoice) utterance.voice = deVoice;

  window.speechSynthesis.speak(utterance);
}

// ============================================================================
// 7. SỰ KIỆN TƯƠNG TÁC & PHÍM TẮT
// ============================================================================
elCard.addEventListener("click", () => elCard.classList.toggle("is-flipped"));

document.getElementById("btn-speak-normal").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const fullPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(fullPhrase, 1.0);
});

document.getElementById("btn-speak-slow").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (!card) return;
  const fullPhrase = card.article ? `${card.article.split("/")[0]} ${card.word}` : card.word;
  speakGerman(fullPhrase, 0.7);
});

document.getElementById("btn-speak-example").addEventListener("click", () => {
  const card = filteredCards[currentIndex];
  if (card?.example) speakGerman(card.example, 0.95);
});

document.getElementById("btn-prev").addEventListener("click", () => {
  if (!filteredCards.length) return;
  currentIndex = (currentIndex - 1 + filteredCards.length) % filteredCards.length;
  renderCard();
});

document.getElementById("btn-next").addEventListener("click", () => {
  if (!filteredCards.length) return;
  currentIndex = (currentIndex + 1) % filteredCards.length;
  renderCard();
});

document.getElementById("btn-shuffle").addEventListener("click", () => {
  for (let i = filteredCards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [filteredCards[i], filteredCards[j]] = [filteredCards[j], filteredCards[i]];
  }
  currentIndex = 0;
  renderCard();
});

function markCard(status) {
  const card = filteredCards[currentIndex];
  if (!card) return;
  progressMap[card.id] = status;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progressMap));
  if (currentIndex < filteredCards.length - 1) currentIndex++;
  renderCard();
}

document.getElementById("btn-known").addEventListener("click", () => markCard("known"));
document.getElementById("btn-again").addEventListener("click", () => markCard("again"));

elMode.addEventListener("change", () => {
  updateTopicOptions();
  applyFilters();
});
elKapitel.addEventListener("change", () => {
  updateTopicOptions();
  applyFilters();
});
elTopic.addEventListener("change", applyFilters);
elPos.addEventListener("change", applyFilters);
elSearch.addEventListener("input", applyFilters);

document.addEventListener("keydown", (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === "INPUT" || activeTag === "SELECT") return;

  if (e.code === "Space" && currentView === "flashcard") {
    e.preventDefault();
    elCard.classList.toggle("is-flipped");
  } else if (e.code === "ArrowRight") {
    document.getElementById("btn-next").click();
  } else if (e.code === "ArrowLeft") {
    document.getElementById("btn-prev").click();
  } else if (e.key.toLowerCase() === "a") {
    document.getElementById("btn-speak-normal").click();
  }
});

document.getElementById("csv-file-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    allCards = transformSheetRows(parseCSV(ev.target.result));
    const kCount = new Set(allCards.map(c => c.kapitel)).size;
    const tCount = new Set(allCards.map(c => c.topic)).size;
    document.getElementById("stats-summary").textContent =
      `Đã nạp ${allCards.length} từ vựng (${kCount} Kapitel, ${tCount} chủ đề) từ file CSV`;
    populateFilters();
    applyFilters();
  };
  reader.readAsText(file, "UTF-8");
});

// ============================================================================
// 8. KHỞI CHẠY & TẢI DỮ LIỆU TỪ GOOGLE SHEETS
// ============================================================================
async function fetchSheetCSV() {
  for (const url of CSV_URLS) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const text = await res.text();
      if (text && !text.trim().startsWith("<!DOCTYPE html")) {
        return text;
      }
    } catch {
      // Thử URL dự phòng tiếp theo
    }
  }
  throw new Error("Không thể tải dữ liệu từ Google Sheets");
}

async function init() {
  try {
    const csvText = await fetchSheetCSV();
    allCards = transformSheetRows(parseCSV(csvText));
    const kCount = new Set(allCards.map(c => c.kapitel)).size;
    const tCount = new Set(allCards.map(c => c.topic)).size;
    document.getElementById("stats-summary").textContent =
      `Đồng bộ thành công ${allCards.length} từ vựng (${kCount} Kapitel, ${tCount} chủ đề) từ Google Sheets`;
    populateFilters();
    applyFilters();
  } catch (err) {
    document.getElementById("stats-summary").textContent =
      "Lỗi tải tự động — Hãy kiểm tra quyền chia sẻ công khai của Sheet hoặc nạp CSV bên dưới.";
    console.error(err);
  }
}

init();
