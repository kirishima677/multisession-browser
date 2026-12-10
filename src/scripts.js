const $ = (selector) => document.querySelector(selector);
let state,
  selectedId = "",
  selectedRequestId,
  documentKey = "",
  request = 0,
  localRequest = 0,
  localResult,
  localBusy = false,
  projectBusy = false,
  matches = [],
  matchIndex = -1;
async function invoke(action, payload = {}) {
  const result = await window.scriptViewer.invoke(action, payload);
  if (result.error) throw new Error(result.error);
  return result;
}
function notice(selector, text) {
  $(selector).textContent = text;
  $(selector).hidden = !text;
}
function clearSource(message = "ファイルを選択するとコードを表示します。") {
  request++;
  selectedId = "";
  selectedRequestId = undefined;
  $("#source-code").value = "";
  $("#source-name").textContent = "ファイルを選択";
  $("#source-url").textContent = "左の一覧からJavaScriptを選んでください。";
  $("#source-url").removeAttribute("title");
  $("#source-meta").textContent = "本文は選択時に取得します。";
  $("#source-empty").textContent = message;
  $("#source-empty").hidden = false;
  $("#copy-url").disabled = true;
  $("#copy-source").disabled = true;
  clearLocal();
  searchCode();
}
function renderFiles() {
  const query = $("#file-filter").value.trim().toLowerCase();
  const files = state.files.filter((f) =>
    `${f.name} ${f.url}`.toLowerCase().includes(query),
  );
  $("#file-count").textContent = `${files.length} / ${state.files.length}件`;
  const labels = {
    loaded: "読み込み済み",
    loading: "読み込み中",
    failed: "読み込み失敗",
    redirected: "転送",
  };
  $("#file-list").replaceChildren(
    ...files.map((file) => {
      const button = document.createElement("button");
      button.className = `file${selectedId === file.id ? " selected" : ""}`;
      button.setAttribute("aria-pressed", String(selectedId === file.id));
      button.title = file.url;
      const name = document.createElement("span"),
        meta = document.createElement("span");
      name.className = "file-name";
      name.textContent = file.name;
      meta.className = "file-info";
      meta.textContent = `${file.domain} · ${labels[file.state] || file.state}`;
      button.append(name, meta);
      button.addEventListener("click", () => showSource(file));
      return button;
    }),
  );
  if (!files.length) {
    const empty = document.createElement("p");
    empty.className = "list-empty";
    empty.textContent = query
      ? "一致するファイルはありません。"
      : "外部JavaScriptが見つかりません。一覧を更新するか、対象タブを再読み込みしてください。";
    $("#file-list").append(empty);
  }
}
function render(next) {
  if (state && next.revision < state.revision) return;
  const oldRoot = state?.project?.root;
  state = next;
  const key = `${state.selectedId}:${state.generation}`;
  const selected = state.files.find((f) => f.id === selectedId);
  if (
    documentKey !== key ||
    (selectedId && (!selected || selected.requestId !== selectedRequestId))
  ) {
    documentKey = key;
    clearSource();
  }
  const target = state.tabs.find((t) => t.id === state.selectedId);
  $("#target-tab").replaceChildren(
    new Option("対象のWebタブを選択", ""),
    ...state.tabs.map((t) => new Option(`${t.sessionName} / ${t.title}`, t.id)),
  );
  $("#target-tab").value = target?.id || "";
  $("#target-tab").style.borderLeft = `4px solid ${target?.color || "#dfe4ef"}`;
  $("#target-url").textContent =
    target?.url || "Webタブを開いてから選択してください。";
  $("#refresh").disabled = !target;
  $("#activate-tab").disabled = !target;
  $("#project-path").textContent =
    state.project.root || "このサイトで使うフォルダを選択してください。";
  $("#project-path").title = state.project.root || "";
  $("#choose-project").disabled =
    projectBusy || !/^https?:\/\//.test(target?.url || "");
  $("#choose-project").textContent = state.project.root
    ? "フォルダを変更"
    : "フォルダを選択";
  $("#clear-project").disabled = projectBusy || !state.project.root;
  notice("#viewer-error", state.error || state.project.error);
  notice(
    "#viewer-message",
    state.limited
      ? "一覧の上限500件に達しました。対象タブの再読み込みで一覧を作り直せます。"
      : "",
  );
  renderFiles();
  if (oldRoot !== state.project.root && selectedId) loadLocal();
}
async function showSource(file) {
  clearSource("コードを取得中…");
  selectedId = file.id;
  selectedRequestId = file.requestId;
  const current = ++request;
  $("#source-name").textContent = file.name;
  $("#source-url").textContent = file.url;
  $("#source-url").title = file.url;
  $("#copy-url").disabled = false;
  renderFiles();
  loadLocal();
  try {
    const result = await invoke("source", { id: file.id });
    if (request !== current) return;
    $("#source-code").value = result.body;
    $("#source-empty").hidden = Boolean(result.body.length);
    $("#source-empty").textContent = "空のファイルです。";
    $("#source-meta").textContent =
      `${result.body.split("\n").length.toLocaleString()}行 · ${(result.bytes / 1024).toFixed(1)} KiB`;
    $("#copy-source").disabled = false;
    searchCode();
  } catch (error) {
    if (request !== current) return;
    $("#source-empty").textContent = error.message;
  }
}
function localControls() {
  $("#local-file").disabled = localBusy || !localResult?.candidates.length;
  $("#choose-local-file").disabled =
    localBusy || !selectedId || !state?.project.root;
  $("#open-vscode").disabled = localBusy || !$("#local-file").value;
}
function clearLocal() {
  localRequest++;
  localBusy = false;
  localResult = undefined;
  $("#local-file").replaceChildren(new Option("対応するファイルを選択", ""));
  $("#local-message").textContent =
    "プロジェクトフォルダとJavaScriptを選択してください。";
  localControls();
}
function renderLocal(result) {
  localResult = result;
  localBusy = false;
  $("#local-file").replaceChildren(
    new Option(
      result.candidates.length > 1
        ? "候補から選択してください"
        : "対応するファイルを選択",
      "",
    ),
    ...result.candidates.map(
      (file) =>
        new Option(
          `${file.relative}${file.remembered ? "（指定済み）" : ""}`,
          file.id,
        ),
    ),
  );
  if (result.candidates.length === 1)
    $("#local-file").value = result.candidates[0].id;
  $("#local-message").textContent = [
    result.message,
    result.candidates.length
      ? "パスを確認してVS Codeで開いてください。"
      : result.root
        ? "同名ファイルが見つかりません。「ファイルを指定」で対応するソースを選べます。"
        : "ローカルプロジェクトを選択してください。",
    result.limited
      ? "検索範囲の上限に達しました。見つからない場合はファイルを指定してください。"
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  localControls();
}
async function loadLocal() {
  const id = selectedId,
    run = ++localRequest;
  localBusy = true;
  localControls();
  $("#local-message").textContent = "対応するファイルを検索中…";
  try {
    const result = await invoke("local-find", { id });
    if (run === localRequest && id === selectedId) renderLocal(result);
  } catch (error) {
    if (run !== localRequest) return;
    localBusy = false;
    localResult = undefined;
    $("#local-file").replaceChildren(new Option("対応するファイルを選択", ""));
    $("#local-message").textContent = error.message;
    localControls();
  }
}
function searchCode() {
  const body = $("#source-code").value,
    query = $("#code-query").value;
  matches = [];
  if (query) {
    const pattern = new RegExp(
      query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "giu",
    );
    let match;
    while (matches.length < 10000 && (match = pattern.exec(body)))
      matches.push(match.index);
  }
  matchIndex = matches.length ? 0 : -1;
  highlightMatch(false);
}
function highlightMatch(focus = true) {
  $("#match-count").textContent = $("#code-query").value
    ? `${matchIndex + 1} / ${matches.length}${matches.length === 10000 ? "+" : ""}`
    : "";
  $("#previous-match").disabled = !matches.length;
  $("#next-match").disabled = !matches.length;
  if (matchIndex < 0) return;
  const code = $("#source-code"),
    start = matches[matchIndex];
  code.setSelectionRange(start, start + $("#code-query").value.length);
  if (focus) code.focus();
  const line = code.value.slice(0, start).split("\n").length - 1;
  code.scrollTop = Math.max(
    0,
    line * parseFloat(getComputedStyle(code).lineHeight) -
      code.clientHeight / 2,
  );
}
function handle(action) {
  return async () => {
    notice("#viewer-error", "");
    try {
      await action();
    } catch (error) {
      notice("#viewer-error", error.message);
    }
  };
}
$("#target-tab").addEventListener(
  "change",
  handle(async () => {
    if ($("#target-tab").value)
      render(await invoke("select-tab", { id: $("#target-tab").value }));
  }),
);
$("#refresh").addEventListener(
  "click",
  handle(async () => render(await invoke("refresh"))),
);
$("#activate-tab").addEventListener(
  "click",
  handle(() => invoke("activate-source")),
);
$("#file-filter").addEventListener("input", renderFiles);
$("#code-query").addEventListener("input", searchCode);
$("#code-query").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && matches.length) {
    event.preventDefault();
    matchIndex =
      (matchIndex + (event.shiftKey ? -1 : 1) + matches.length) %
      matches.length;
    highlightMatch(false);
  }
});
for (const [id, direction] of [
  ["#previous-match", -1],
  ["#next-match", 1],
])
  $(id).addEventListener("click", () => {
    matchIndex = (matchIndex + direction + matches.length) % matches.length;
    highlightMatch();
  });
$("#wrap-lines").addEventListener(
  "change",
  () => ($("#source-code").wrap = $("#wrap-lines").checked ? "soft" : "off"),
);
$("#copy-url").addEventListener(
  "click",
  handle(() => invoke("copy-url", { id: selectedId })),
);
$("#copy-source").addEventListener(
  "click",
  handle(() => invoke("copy-source", { id: selectedId })),
);
for (const [button, action] of [
  ["#choose-project", "choose-project"],
  ["#clear-project", "clear-project"],
]) {
  $(button).addEventListener(
    "click",
    handle(async () => {
      projectBusy = true;
      render(state);
      try {
        const result = await invoke(action);
        if (!result.canceled) render(result);
      } finally {
        projectBusy = false;
        render(state);
      }
    }),
  );
}
$("#local-file").addEventListener("change", localControls);
$("#choose-local-file").addEventListener(
  "click",
  handle(async () => {
    const id = selectedId,
      run = ++localRequest,
      previous = localResult;
    localBusy = true;
    localControls();
    try {
      const result = await invoke("local-choose", { id });
      if (run !== localRequest || selectedId !== id) return;
      if (!result.canceled) renderLocal(result);
      else if (previous) renderLocal(previous);
    } finally {
      if (run === localRequest) {
        localBusy = false;
        localControls();
      }
    }
  }),
);
$("#open-vscode").addEventListener(
  "click",
  handle(async () => {
    const id = selectedId,
      run = ++localRequest;
    localBusy = true;
    localControls();
    try {
      const result = await invoke("local-open", {
        id,
        candidateId: $("#local-file").value,
      });
      if (run === localRequest && selectedId === id)
        $("#local-message").textContent =
          `VS Codeに渡しました：${result.relative}`;
    } finally {
      if (run === localRequest) {
        localBusy = false;
        localControls();
      }
    }
  }),
);
window.scriptViewer.onFind(() => {
  $("#code-query").focus();
  $("#code-query").select();
});
window.scriptViewer.onState(render);
handle(async () => render(await invoke("state")))();
