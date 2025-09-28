const saveBtn = document.getElementById("saveBtn");
const diaryInput = document.getElementById("diaryInput");
const entriesDiv = document.getElementById("entries");

let entries = [];

saveBtn.addEventListener("click", () => {
  const text = diaryInput.value.trim();
  if (text) {
    const entry = {
      text,
      time: new Date().toLocaleString("th-TH")
    };
    entries.unshift(entry);
    renderEntries();
    diaryInput.value = "";
  }
});

function renderEntries() {
  entriesDiv.innerHTML = "";
  entries.forEach(entry => {
    const div = document.createElement("div");
    div.className = "entry";
    div.innerHTML = `<p>${entry.text}</p><small>🕒 ${entry.time}</small>`;
    entriesDiv.appendChild(div);
  });
}
