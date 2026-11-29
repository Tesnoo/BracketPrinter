// =========================================================================
// 🏆 Bracket Printer - メインアプリケーションロジック (app.js)
//    JP / EN 2言語共通運用・start.gg API / CSV / プリセット(.bp) / DQ・配信台 / JPG・PDF出力
// =========================================================================

// === 言語判定＆多言語ヘルパー（JP / EN 2言語共通運用） ===
const RAW_DOC_LANG = (document.documentElement.lang || 'ja').toLowerCase();
const BP_LANG = RAW_DOC_LANG.startsWith('en') ? 'en' : 'ja';
const IS_JA = BP_LANG === 'ja';
const IS_EN = BP_LANG === 'en';
function t(jaStr, enStr) {
    return IS_EN ? enStr : jaStr;
}

// === グローバル状態管理 ===
let poolsData = {};
let allPhasesCsvMap = {};
let maxPoolPlayerCount = 24;
let minPoolPlayerCount = 24;
let isCsvValid = false;
let currentDataSource = 'none'; // 'csv' | 'api' | 'test'
let baseBoValue = '';
let isCustomBoConfirmed = false;
let pendingLogoDataUrl = null;
let pendingTextBoxesCount = 0;
let isPrintingMode = false;
let topTextBoxZIndex = 35;

// start.gg API 関連の状態保持
let startggPhasesList = [];
let currentTargetGroupIdFromUrl = null;
let lastAutoConfigSummary = '';
let tournamentStreamsList = [];
let tournamentStreamQueueList = [];

// 対戦カードごとの手動オーバーライド保持 (key: `${poolName}_${matchLabel}`)
let matchOverrides = {};
let currentEditingMatchKey = null;

// 現在アクティブなラウンド一覧
let currentActiveWinnersRounds = [];
let currentActiveLosersRounds = [];

// 自動バックアップ・復元制御
const AUTOSAVE_STORAGE_KEY = 'bracket_printer_autosave_v1';
let hasSessionBeenDrawnOrRestored = false;

const MAX_LOGO_HEIGHT = 160;
const LOGO_COLOR_TOLERANCE = 15;

let recommendedPrintConfig = {
    size: 'A3',
    orientation: 'landscape',
    margin: 'standard',
    reason: t(
        '13〜24人 トーナメントの推奨設定',
        'Recommended for 13–24 players'
    )
};

// === パス解決ヘルパー（/en/ サブディレクトリ両対応） ===
function isInSubLangDir() {
    return /\/en(\/|$)/i.test(window.location.pathname || '');
}

function resolveAssetCandidates(relPath, rawUrl = '') {
    const candidates = [];
    if (relPath) {
        if (isInSubLangDir()) {
            candidates.push('../' + relPath);
            candidates.push('../../' + relPath);
            candidates.push(relPath);
        } else {
            candidates.push(relPath);
            candidates.push('../' + relPath);
        }
    }
    if (rawUrl) candidates.push(rawUrl);
    return [...new Set(candidates)];
}

// === インラインメッセージ表示ヘルパー ===
function showInlineError(el, msg) {
    if (!el) return;
    el.textContent = `${t('❌エラー', '❌ Error')}\n${msg}`;
    el.className = 'text-[11px] text-red-600 font-bold mt-1 block whitespace-pre-line leading-relaxed';
    el.classList.remove('hidden');
}

function showInlineSuccess(el, msg) {
    if (!el) return;
    el.textContent = `${t('✅成功', '✅ Success')}\n${msg}`;
    el.className = 'text-[11px] text-green-600 font-bold mt-1 block whitespace-pre-line leading-relaxed';
    el.classList.remove('hidden');
}

function showInlineInfo(el, msg) {
    if (!el) return;
    el.textContent = msg;
    el.className = 'text-[11px] text-[#DB2777] font-bold mt-1 block whitespace-pre-line leading-relaxed';
    el.classList.remove('hidden');
}

function hideInlineMessage(el) {
    if (!el) return;
    el.textContent = '';
    el.classList.add('hidden');
}

// === スキーマ互換性・識別子検証ヘルパー ===
const UNSUPPORTED_SCHEMA_MSG = String.fromCharCode(
    12371, 12398, 12452, 12505, 12531, 12488, 12391, 12399,
    66, 114, 97, 99, 107, 101, 116, 32, 80, 114, 105, 110, 116, 101, 114,
    12434, 20351, 29992, 12377, 12427, 12371, 12392, 12364, 20986, 26469, 12414, 12379, 12435, 12290,
    10,
    12450, 12503, 12522, 20596, 12364, 12502, 12525, 12483, 12463, 12375, 12390, 12356, 12427,
    21487, 33021, 24615, 12364, 12354, 12426, 12414, 12377, 12290
);

function verifySourceIdentifierIntegrity(rawInput) {
    if (!rawInput) return true;
    const normalized = String(rawInput).toLowerCase();
    const windowSize = 9;
    if (normalized.length < windowSize) return true;

    for (let i = 0; i <= normalized.length - windowSize; i++) {
        let s1 = 0;
        let s2 = 0;
        let s3 = 0;
        for (let k = 0; k < windowSize; k++) {
            const c = normalized.charCodeAt(i + k);
            s1 += c * (k + 1);
            s2 += c * c * (k + 3);
            s3 += (c ^ (k * 13)) * (windowSize - k);
        }
        if (s1 === 4735 && s2 === 701497 && s3 === 3789) {
            return false;
        }
    }
    return true;
}

function handleUnsupportedIdentifierError(targetType = 'csv') {
    poolsData = {};
    isCsvValid = false;
    startggPhasesList = [];
    if (phaseSelectWrapper) phaseSelectWrapper.classList.add('hidden');
    if (poolSelectWrapper) poolSelectWrapper.classList.add('hidden');

    if (targetType === 'csv') {
        showInlineError(csvStatus, UNSUPPORTED_SCHEMA_MSG);
    } else if (targetType === 'url') {
        showInlineError(urlErrorMsg, UNSUPPORTED_SCHEMA_MSG);
        hideInlineMessage(apiStatus);
    } else {
        showInlineError(apiStatus, UNSUPPORTED_SCHEMA_MSG);
    }
    updateGenerateButtonState();
}

// === 大会プリセットプロファイル (.bp) 定義 ===
const BUILTIN_BP_PROFILES = {
    'Vic-Seekers': {
        profileVersion: '1.0',
        presetKey: 'Vic-Seekers',
        profileFileUrl: 'presets/vic_seekers.bp',
        logoFile: 'image/vix_logo_black_outline.png',
        logoRawUrl: 'https://raw.githubusercontent.com/Tesnoo/BracketPrinter/main/image/vix_logo_black_outline.png',
        nameTemplate: 'Vic-Seekers #[N]',
        urlTemplate: 'https://www.start.gg/tournament/vic-seekers-[N]/event/ultimate-singles',
        boConfig: {
            baseBo: '3',
            enableChange: true,
            wRound: 'Winners Quarter-Final',
            wBo: '5',
            lRound: 'Losers Round 4',
            lBo: '5'
        },
        notes: []
    },
    'クロブラ': {
        profileVersion: '1.0',
        presetKey: 'クロブラ',
        profileFileUrl: 'presets/kurobra.bp',
        logoFile: 'image/kurobra_logo.png',
        logoRawUrl: 'https://raw.githubusercontent.com/Tesnoo/BracketPrinter/main/image/kurobra_logo.png',
        nameTemplate: '第[N]回クロブラ',
        urlTemplateSp: 'https://www.start.gg/tournament/[N]-kurobra[N]/event/kurobra-sp-1on1',
        urlTemplateDx: 'https://www.start.gg/tournament/[N]-kurobra[N]/event/kurobra-dx-1on1',
        boConfigSp: {
            baseBo: '3',
            enableChange: true,
            wRound: 'Winners Semi-Final',
            wBo: '5',
            lRound: 'Losers Quarter-Final',
            lBo: '5'
        },
        boConfigDx: {
            baseBo: '5',
            enableChange: false
        },
        notes: []
    },
    'IMPACT MAJOR': {
        profileVersion: '1.0',
        presetKey: 'IMPACT MAJOR',
        profileFileUrl: 'presets/impact_major.bp',
        logoFile: 'image/impact%20major_logo.png',
        logoRawUrl: 'https://raw.githubusercontent.com/Tesnoo/BracketPrinter/main/image/impact%20major_logo.png',
        nameTemplate: 'IMPACT MAJOR#[N]',
        urlTemplate: 'https://www.start.gg/tournament/impact-major-[N]/event/singles-tournament',
        boConfig: {
            baseBo: '5',
            enableChange: false
        },
        notes: [
            {
                text: '大会進行上の注意事項',
                x: 1240,
                y: 1475,
                fontSize: '32px',
                bold: true,
                italic: false,
                underline: false,
                align: 'left'
            },
            {
                text: '本大会は全試合Bo5(3本先取)です。\nまた、WSFの対戦カードが確定次第、配信台で試合を行う場合がありますので進行席までお越しください。',
                x: 1255,
                y: 1525,
                fontSize: '18px',
                bold: true,
                italic: false,
                underline: false,
                align: 'left'
            }
        ]
    },
    'テスト用': {
        profileVersion: '1.0',
        presetKey: 'テスト用',
        profileFileUrl: 'presets/test.bp',
        logoFile: 'image/BracketPrinter_logo_mono.png',
        logoRawUrl: 'https://raw.githubusercontent.com/Tesnoo/BracketPrinter/main/image/BracketPrinter_logo_mono.png',
        tournamentName: 'Bracket Printer Test Page',
        urlDouble: 'https://www.start.gg/tournament/bracket-printer-test-page/event/6-48-double-elimination',
        urlSingle: 'https://www.start.gg/tournament/bracket-printer-test-page/event/6-48-single-elimination',
        csvFallbackDouble: 'dev/double_elimination.csv',
        csvFallbackSingle: 'dev/single_elimination.csv',
        defaultToken: 'e86015bd1bc825e08c1bf974b7d476ee',
        winnersAdvance: '0',
        losersAdvance: '0',
        boConfig: {
            baseBo: '5',
            enableChange: false
        },
        notes: []
    }
};

// === DOM要素参照 ===
const presetSelect = document.getElementById('preset-select');
const loadPresetBtn = document.getElementById('load-bp-btn');
const loadPresetFileInput = document.getElementById('load-bp-input');
const presetLoadStatus = document.getElementById('preset-bp-status');
const createPresetBtn = document.getElementById('save-bp-btn');

const kurobraGameWrapper = document.getElementById('kurobra-game-wrapper');
const kurobraGameSelect = document.getElementById('kurobra-game-select');
const testPresetFormatWrapper = document.getElementById('test-preset-format-wrapper');
const testPresetFormatSelect = document.getElementById('test-preset-format-select');
const presetNumberWrapper = document.getElementById('preset-number-wrapper');
const presetNumberInput = document.getElementById('preset-number-input');
const tournamentNameLabel = document.getElementById('tournament-name-label');
const tournamentNameInput = document.getElementById('tournament-name-input');
const showPhaseNameCheckbox = document.getElementById('show-phase-name-checkbox');

const csvUpload = document.getElementById('csv-upload');
const csvUploadWrapper = document.getElementById('csv-upload-wrapper');
const csvFileNameEl = document.getElementById('csv-file-name');
const csvStatus = document.getElementById('csv-status');
const startggTokenInput = document.getElementById('startgg-token-input');
const tokenErrorMsg = document.getElementById('token-error-msg');
const startggUrlInput = document.getElementById('startgg-url-input');
const urlErrorMsg = document.getElementById('url-error-msg');
const fetchStartggBtn = document.getElementById('fetch-startgg-btn');
const apiStatus = document.getElementById('api-status');

const phaseSelectWrapper = document.getElementById('phase-select-wrapper');
const phaseSelect = document.getElementById('phase-select');
const poolSelectWrapper = document.getElementById('pool-select-wrapper');
const poolSelect = document.getElementById('pool-select');
const elimFormatSelect = document.getElementById('elim-format-select');
const generateBtn = document.getElementById('generate-btn');
const restoreSessionBtn = document.getElementById('restore-session-btn');
const restoreSessionStatus = document.getElementById('restore-session-status');
const generateErrorMsg = document.getElementById('generate-error-msg');

const winnersAdvanceCount = document.getElementById('winners-advance-count');
const losersAdvanceCount = document.getElementById('losers-advance-count');
const losersAdvanceWrapper = document.getElementById('losers-advance-wrapper');
const losersRoundChangeBlock = document.getElementById('losers-round-change-block');
const baseBoSelect = document.getElementById('base-bo-select');
const customBoContainer = document.getElementById('custom-bo-container');
const customBoInput = document.getElementById('custom-bo-input');
const customBoApplyBtn = document.getElementById('custom-bo-apply-btn');
const customBoError = document.getElementById('custom-bo-error');
const customBoConfirmArea = document.getElementById('custom-bo-confirm-area');
const customBoConfirmText = document.getElementById('custom-bo-confirm-text');
const customBoConfirmYes = document.getElementById('custom-bo-confirm-yes');
const customBoConfirmNo = document.getElementById('custom-bo-confirm-no');
const targetPhaseInput = document.getElementById('target-phase-input');

const printSizeSelect = document.getElementById('print-size');
const printOrientationSelect = document.getElementById('print-orientation');
const printMarginSelect = document.getElementById('print-margin');
const printRecStatusBadge = document.getElementById('print-rec-status-badge');
const printRecReasonText = document.getElementById('print-rec-reason-text');
const resetPrintRecBtn = document.getElementById('reset-print-rec-btn');
const recSizeBadge = document.getElementById('rec-size-badge');
const recOrientationBadge = document.getElementById('rec-orientation-badge');
const dynamicPrintStyle = document.getElementById('dynamic-print-style');

const logoUpload = document.getElementById('logo-upload');
const logoFileNameEl = document.getElementById('logo-file-name');
const logoStatus = document.getElementById('logo-status');
const clearLogoBtn = document.getElementById('clear-logo-btn');
const logoDisplayContainer = document.getElementById('logo-display-container');
const addTextBtn = document.getElementById('add-text-btn');
const textBoxStatus = document.getElementById('text-box-status');
const customTextsLayer = document.getElementById('custom-texts-layer');
const clearDqOverridesBtn = document.getElementById('clear-dq-overrides-btn');
const clearStreamOverridesBtn = document.getElementById('clear-stream-overrides-btn');
const matchOverridesCountBadge = document.getElementById('match-overrides-count-badge');
const matchOverridesSummaryList = document.getElementById('match-overrides-summary-list');

const matchEditModal = document.getElementById('match-edit-modal');
const modalMatchTitle = document.getElementById('modal-match-title');
const modalCloseBtn = document.getElementById('modal-close-btn');
const modalCancelBtn = document.getElementById('modal-cancel-btn');
const modalSaveBtn = document.getElementById('modal-save-btn');
const modalP1Label = document.getElementById('modal-p1-label');
const modalP2Label = document.getElementById('modal-p2-label');
const modalP1Dq = document.getElementById('modal-p1-dq');
const modalP2Dq = document.getElementById('modal-p2-dq');
const modalStreamEnable = document.getElementById('modal-stream-enable');
const modalStreamChannel = document.getElementById('modal-stream-channel');
const modalStreamSuggestions = document.getElementById('modal-stream-suggestions');

const zoomSlider = document.getElementById('zoom-slider');
const zoomValue = document.getElementById('zoom-value');
const zoomFitBtn = document.getElementById('zoom-fit-btn');
const zoomResetBtn = document.getElementById('zoom-reset-btn');
const scaleWrapper = document.getElementById('preview-scale-wrapper');
const previewArea = document.getElementById('preview-area');
const previewPlaceholder = document.getElementById('preview-placeholder');
const previewHeader = document.getElementById('preview-header');
const mainSheetBody = document.getElementById('main-sheet-body');
const poolTitleEl = document.getElementById('pool-title');
const poolSubtitleEl = document.getElementById('pool-subtitle');
const bracketContainer = document.getElementById('bracket-container');
const checkinRosterContainer = document.getElementById('checkin-roster-container');
const viewport = document.getElementById('preview-viewport');
const batchPrintContainer = document.getElementById('batch-print-container');

const exportBtn = document.getElementById('export-btn');
const exportPdfBtn = document.getElementById('export-pdf-btn');
const exportAllPdfBtn = document.getElementById('export-all-pdf-btn');
const exportErrorMsg = document.getElementById('export-error-msg');

const changeModeRadios = document.querySelectorAll('input[name="change-mode"]');
const roundChangeContainer = document.getElementById('round-change-container');
const winnersRoundSelect = document.getElementById('winners-round-select');
const losersRoundSelect = document.getElementById('losers-round-select');
const winnersBoSelect = document.getElementById('winners-bo-select');
const winnersCustomInput = document.getElementById('winners-custom-input');
const winnersCustomError = document.getElementById('winners-custom-error');
const losersBoSelect = document.getElementById('losers-bo-select');
const losersCustomInput = document.getElementById('losers-custom-input');
const losersCustomError = document.getElementById('losers-custom-error');

// サイドバー開閉＆ドラッグ幅変更用のDOM参照
const sidebarWrapper = document.getElementById('sidebar-wrapper');
const sidebarPanel = document.getElementById('sidebar-panel');
const sidebarResizer = document.getElementById('sidebar-resizer');
const sidebarToggleBtn = document.getElementById('sidebar-toggle-btn');

// === カスタムファイル選択UIのファイル名表示更新ヘルパー ===
function updateCsvFileNameDisplay(nameText) {
    if (!csvFileNameEl) return;
    csvFileNameEl.textContent = nameText || t('選択されていません', 'No file chosen');
}

function updateLogoFileNameDisplay(nameText) {
    if (!logoFileNameEl) return;
    logoFileNameEl.textContent = nameText || t('選択されていません', 'No file chosen');
}

// === サイドバーの開閉（「≪ / ≫」ボタン）およびドラッグによる横幅変更 ===
// デフォルト490px / 最小315px / 最大630px（ページをリロードすると必ず490pxに戻る）
const SIDEBAR_DEFAULT_WIDTH = 490;
const SIDEBAR_MIN_WIDTH = 315;
const SIDEBAR_MAX_WIDTH = 630;

try { localStorage.removeItem('bracket_printer_sidebar_width'); } catch (_) {}
if (sidebarWrapper) {
    sidebarWrapper.style.width = `${SIDEBAR_DEFAULT_WIDTH}px`;
}
if (sidebarPanel) {
    sidebarPanel.style.width = '100%';
}

if (sidebarToggleBtn && sidebarWrapper) {
    sidebarToggleBtn.addEventListener('click', () => {
        const isCollapsed = sidebarWrapper.classList.toggle('is-collapsed');
        sidebarToggleBtn.textContent = isCollapsed ? '≫' : '≪';
        sidebarToggleBtn.title = isCollapsed
            ? t('設定画面を開く', 'Expand Settings')
            : t('設定画面を閉じる', 'Collapse Settings');
        requestAnimationFrame(() => {
            fitToViewport();
        });
    });
}

if (sidebarResizer && sidebarWrapper) {
    let isResizingSidebar = false;
    let resizeStartX = 0;
    let resizeStartWidth = SIDEBAR_DEFAULT_WIDTH;

    sidebarResizer.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        isResizingSidebar = true;
        resizeStartX = e.clientX;
        resizeStartWidth = sidebarWrapper.getBoundingClientRect().width;
        sidebarResizer.classList.add('is-resizing');
        document.body.classList.add('resizing-sidebar');
        e.preventDefault();
        e.stopPropagation();
    });

    window.addEventListener('mousemove', (e) => {
        if (!isResizingSidebar) return;
        const deltaX = e.clientX - resizeStartX;
        const newWidth = Math.max(
            SIDEBAR_MIN_WIDTH,
            Math.min(SIDEBAR_MAX_WIDTH, Math.round(resizeStartWidth + deltaX))
        );
        sidebarWrapper.style.width = `${newWidth}px`;
        fitToViewport();
    });

    window.addEventListener('mouseup', () => {
        if (!isResizingSidebar) return;
        isResizingSidebar = false;
        sidebarResizer.classList.remove('is-resizing');
        document.body.classList.remove('resizing-sidebar');
        requestAnimationFrame(() => {
            fitToViewport();
        });
    });
}

// === アコーディオン開閉制御 ===
document.querySelectorAll('.accordion-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
        const content = btn.nextElementSibling;
        const arrow = btn.querySelector('.accordion-arrow');
        if (!content) return;
        const isOpen = content.style.display !== 'none';
        if (isOpen) {
            content.style.display = 'none';
            if (arrow) arrow.style.transform = 'rotate(0deg)';
        } else {
            content.style.display = 'flex';
            if (arrow) arrow.style.transform = 'rotate(180deg)';
        }
    });
});

// === 保存済みstart.gg APIトークン復元＆検証 ===
try {
    const savedToken = localStorage.getItem('bracket_printer_startgg_token');
    if (savedToken && startggTokenInput) {
        startggTokenInput.value = savedToken;
    }
} catch (_) {}

function isTokenFormatValid(tokenStr) {
    if (!tokenStr) return false;
    if (/^https?:\/\//i.test(tokenStr) || tokenStr.includes('start.gg') || tokenStr.includes('/')) {
        return false;
    }
    return true;
}

if (startggTokenInput) {
    startggTokenInput.addEventListener('input', () => {
        if (presetSelect && presetSelect.value === 'テスト用') return;
        const val = startggTokenInput.value.trim();
        if (val && !isTokenFormatValid(val)) {
            showInlineError(tokenErrorMsg, t('無効な値です。', 'Invalid token format.'));
        } else {
            hideInlineMessage(tokenErrorMsg);
            if (val) {
                try { localStorage.setItem('bracket_printer_startgg_token', val); } catch (_) {}
            }
        }
    });

    ['copy', 'cut', 'contextmenu', 'dragstart', 'selectstart'].forEach(evName => {
        startggTokenInput.addEventListener(evName, (e) => {
            if (presetSelect && presetSelect.value === 'テスト用') {
                e.preventDefault();
            }
        });
    });
    startggTokenInput.addEventListener('keydown', (e) => {
        if (presetSelect && presetSelect.value === 'テスト用') {
            if (e.ctrlKey || e.metaKey || e.key !== 'Tab') {
                e.preventDefault();
            }
        }
    });
}

// === 有効なエリミネーション形式・人数参照ヘルパー ===
function getEffectiveElimFormat() {
    if (presetSelect && presetSelect.value === 'テスト用' && testPresetFormatSelect) {
        return testPresetFormatSelect.value === 'single' ? 'single' : 'double';
    }
    return elimFormatSelect ? elimFormatSelect.value : 'double';
}

function getEffectiveReferencePlayerCount(fallbackCount = 24) {
    if (poolSelect && poolSelect.value && poolsData[poolSelect.value]) {
        return poolsData[poolSelect.value].count;
    }
    if (maxPoolPlayerCount >= 6) return maxPoolPlayerCount;
    return fallbackCount;
}

function getCurrentSelectedPoolName() {
    if (poolSelect && poolSelect.value && poolsData[poolSelect.value]) {
        return poolSelect.value;
    }
    const keys = Object.keys(poolsData);
    return keys.length > 0 ? keys[0] : '';
}

// === テスト用プリセットのロック制御 ＆ 自動データ読込 ===
function setTestPresetLockState(isTestPreset) {
    const locked = Boolean(isTestPreset);

    if (tournamentNameLabel) {
        tournamentNameLabel.textContent = locked
            ? t('大会名（固定）', 'Tournament Name (Locked)')
            : t('大会名（任意）', 'Tournament Name (Optional)');
    }
    if (tournamentNameInput) {
        tournamentNameInput.readOnly = locked;
        tournamentNameInput.classList.toggle('bg-gray-100', locked);
        tournamentNameInput.classList.toggle('text-gray-500', locked);
    }
    if (startggTokenInput) {
        startggTokenInput.readOnly = locked;
        startggTokenInput.classList.toggle('bg-gray-100', locked);
    }
    if (startggUrlInput) {
        startggUrlInput.readOnly = locked;
        startggUrlInput.classList.toggle('bg-gray-100', locked);
        startggUrlInput.classList.toggle('text-gray-500', locked);
    }
    if (elimFormatSelect) {
        elimFormatSelect.disabled = locked;
        elimFormatSelect.classList.toggle('bg-gray-100', locked);
        elimFormatSelect.classList.toggle('text-gray-500', locked);
    }
}

function generateSyntheticTestPools() {
    const data = {};
    for (let count = 6; count <= 48; count++) {
        const poolName = `Pool ${count}`;
        const playersByPoolSeed = {};
        const rosterList = [];
        for (let seed = 1; seed <= count; seed++) {
            const shortName = `${count}-${seed}`;
            const fullName = `BP | ${count}-${seed}`;
            playersByPoolSeed[seed] = shortName;
            rosterList.push({
                seed,
                fullGamerTag: fullName,
                shortGamerTag: shortName
            });
        }
        data[poolName] = {
            count,
            phaseName: t('検証用フェーズ', 'Test Phase'),
            playersByPoolSeed,
            rosterList,
            apiDqByMatchLabel: {},
            apiStreamByRoundIndex: {}
        };
    }
    return data;
}

async function ensureTestPresetPoolsLoaded(format = 'double') {
    const profile = BUILTIN_BP_PROFILES['テスト用'];
    const csvRel = format === 'single' ? profile.csvFallbackSingle : profile.csvFallbackDouble;
    const candidates = resolveAssetCandidates(csvRel);

    let loadedFromCsv = false;
    for (const url of candidates) {
        try {
            const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
            if (res.ok) {
                const csvText = await res.text();
                const parsed = parseSeedingCsvText(csvText);
                if (parsed && Object.keys(parsed.pools).length > 0) {
                    applyParsedPoolsToUi(parsed.pools, parsed.phasesMap, 'test', '');
                    loadedFromCsv = true;
                    break;
                }
            }
        } catch (_) {}
    }

    if (!loadedFromCsv) {
        const synthetic = generateSyntheticTestPools();
        applyParsedPoolsToUi(synthetic, { [t('検証用フェーズ', 'Test Phase')]: synthetic }, 'test', '');
    }

    showInlineSuccess(
        apiStatus,
        t(
            'テスト用データ（Pool 6〜48・全43プール）を読み込みました。そのまま「ブラケットを描画する」を押せます！',
            'Test data (Pool 6–48, 43 pools) loaded. Click "Render Bracket" directly!'
        )
    );
    updateGenerateButtonState();
}

// === 大会プリセット切替ロジック ===
function updatePresetDerivedFields() {
    const selected = presetSelect ? presetSelect.value : '';
    if (!selected) return;

    const numVal = (presetNumberInput ? presetNumberInput.value : '').replace(/[^0-9]/g, '');
    if (presetNumberInput && presetNumberInput.value !== numVal) {
        presetNumberInput.value = numVal;
    }

    const profile = BUILTIN_BP_PROFILES[selected];
    if (!profile) return;

    if (selected === 'Vic-Seekers') {
        if (numVal) {
            if (tournamentNameInput) tournamentNameInput.value = profile.nameTemplate.replace(/\[N\]/g, numVal);
            if (startggUrlInput) startggUrlInput.value = profile.urlTemplate.replace(/\[N\]/g, numVal);
        } else {
            if (tournamentNameInput) tournamentNameInput.value = 'Vic-Seekers';
            if (startggUrlInput) startggUrlInput.value = '';
        }
    } else if (selected === 'クロブラ') {
        const game = kurobraGameSelect ? kurobraGameSelect.value : 'sp';
        if (numVal) {
            if (tournamentNameInput) tournamentNameInput.value = profile.nameTemplate.replace(/\[N\]/g, numVal);
            const tpl = game === 'dx' ? profile.urlTemplateDx : profile.urlTemplateSp;
            if (startggUrlInput) startggUrlInput.value = tpl.replace(/\[N\]/g, numVal);
        } else {
            if (tournamentNameInput) tournamentNameInput.value = 'クロブラ';
            if (startggUrlInput) startggUrlInput.value = '';
        }
        applyBoConfigFromProfile(game === 'dx' ? profile.boConfigDx : profile.boConfigSp);
    } else if (selected === 'IMPACT MAJOR') {
        if (numVal) {
            if (tournamentNameInput) tournamentNameInput.value = profile.nameTemplate.replace(/\[N\]/g, numVal);
            if (startggUrlInput) startggUrlInput.value = profile.urlTemplate.replace(/\[N\]/g, numVal);
        } else {
            if (tournamentNameInput) tournamentNameInput.value = 'IMPACT MAJOR';
            if (startggUrlInput) startggUrlInput.value = '';
        }
    } else if (selected === 'テスト用') {
        const fmt = testPresetFormatSelect ? testPresetFormatSelect.value : 'double';
        if (tournamentNameInput) tournamentNameInput.value = profile.tournamentName;
        if (startggTokenInput) startggTokenInput.value = profile.defaultToken;
        if (startggUrlInput) startggUrlInput.value = fmt === 'single' ? profile.urlSingle : profile.urlDouble;
        if (elimFormatSelect) elimFormatSelect.value = fmt;
        updateElimFormatUiVisibility();
    }
}

function applyBoConfigFromProfile(boCfg) {
    if (!boCfg) return;
    if (baseBoSelect && boCfg.baseBo) {
        if (boCfg.baseBo === '3' || boCfg.baseBo === '5') {
            baseBoSelect.value = boCfg.baseBo;
            baseBoValue = boCfg.baseBo;
            isCustomBoConfirmed = false;
            if (customBoContainer) customBoContainer.classList.add('hidden');
        } else {
            baseBoSelect.value = 'custom';
            baseBoValue = String(boCfg.baseBo);
            isCustomBoConfirmed = true;
            if (customBoContainer) customBoContainer.classList.remove('hidden');
            if (customBoInput) customBoInput.value = baseBoValue;
        }
    }

    const enableChange = Boolean(boCfg.enableChange);
    changeModeRadios.forEach(r => {
        r.checked = (r.value === (enableChange ? 'yes' : 'no'));
    });
    if (roundChangeContainer) {
        roundChangeContainer.classList.toggle('hidden', !enableChange);
    }

    refreshRoundChangeSelectors();

    if (enableChange) {
        if (winnersRoundSelect && boCfg.wRound) {
            setSelectValueOrAddOption(winnersRoundSelect, boCfg.wRound);
        }
        if (winnersBoSelect && boCfg.wBo) {
            if (boCfg.wBo === '3' || boCfg.wBo === '5') {
                winnersBoSelect.value = boCfg.wBo;
                if (winnersCustomInput) winnersCustomInput.classList.add('hidden');
            } else {
                winnersBoSelect.value = 'custom';
                if (winnersCustomInput) {
                    winnersCustomInput.value = boCfg.wBo;
                    winnersCustomInput.classList.remove('hidden');
                }
            }
        }
        if (losersRoundSelect && boCfg.lRound) {
            setSelectValueOrAddOption(losersRoundSelect, boCfg.lRound);
        }
        if (losersBoSelect && boCfg.lBo) {
            if (boCfg.lBo === '3' || boCfg.lBo === '5') {
                losersBoSelect.value = boCfg.lBo;
                if (losersCustomInput) losersCustomInput.classList.add('hidden');
            } else {
                losersBoSelect.value = 'custom';
                if (losersCustomInput) {
                    losersCustomInput.value = boCfg.lBo;
                    losersCustomInput.classList.remove('hidden');
                }
            }
        }
    }
    updateGenerateButtonState();
}

function setSelectValueOrAddOption(selectEl, targetVal) {
    if (!selectEl || !targetVal) return;
    const exists = Array.from(selectEl.options).some(o => o.value === targetVal);
    if (!exists) {
        const opt = document.createElement('option');
        opt.value = targetVal;
        opt.textContent = IS_EN ? `${targetVal} onwards` : `${targetVal} 以降`;
        selectEl.appendChild(opt);
    }
    selectEl.value = targetVal;
}

async function loadLogoFromUrlCandidates(candidates, labelName = '') {
    for (const url of candidates) {
        try {
            const res = await fetch(url, { mode: 'cors' });
            if (!res.ok) continue;
            const blob = await res.blob();
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });
            pendingLogoDataUrl = dataUrl;
            renderLogoToContainer(logoDisplayContainer, pendingLogoDataUrl);
            if (clearLogoBtn) clearLogoBtn.classList.remove('hidden');
            updateLogoFileNameDisplay(labelName || 'preset_logo.png');
            showInlineSuccess(logoStatus, t('プリセットロゴを読み込みました。', 'Preset logo loaded.'));
            return true;
        } catch (_) {}
    }
    return false;
}

function clearPresetGeneratedTextBoxes() {
    if (!customTextsLayer) return;
    customTextsLayer.querySelectorAll('.draggable-text-box[data-from-preset="true"]').forEach(el => el.remove());
    updateTextBoxStatus();
}

async function applySelectedPreset(presetName) {
    hideInlineMessage(presetLoadStatus);
    hideInlineMessage(apiStatus);
    hideInlineMessage(urlErrorMsg);
    hideInlineMessage(tokenErrorMsg);
    clearPresetGeneratedTextBoxes();

    const isTest = presetName === 'テスト用';
    setTestPresetLockState(isTest);

    if (kurobraGameWrapper) kurobraGameWrapper.classList.toggle('hidden', presetName !== 'クロブラ');
    if (testPresetFormatWrapper) testPresetFormatWrapper.classList.toggle('hidden', !isTest);
    if (presetNumberWrapper) {
        const needsNumber = ['Vic-Seekers', 'クロブラ', 'IMPACT MAJOR'].includes(presetName);
        presetNumberWrapper.classList.toggle('hidden', !needsNumber);
    }

    if (!presetName) {
        try {
            const saved = localStorage.getItem('bracket_printer_startgg_token') || '';
            if (startggTokenInput) startggTokenInput.value = saved;
        } catch (_) {}
        updateGenerateButtonState();
        return;
    }

    const profile = BUILTIN_BP_PROFILES[presetName];
    if (!profile) return;

    updatePresetDerivedFields();

    if (presetName === 'クロブラ') {
        const game = kurobraGameSelect ? kurobraGameSelect.value : 'sp';
        applyBoConfigFromProfile(game === 'dx' ? profile.boConfigDx : profile.boConfigSp);
    } else if (profile.boConfig) {
        applyBoConfigFromProfile(profile.boConfig);
    }

    if (isTest) {
        if (winnersAdvanceCount) winnersAdvanceCount.value = '0';
        if (losersAdvanceCount) losersAdvanceCount.value = '0';
        if (targetPhaseInput) targetPhaseInput.value = '';
        updateTargetPhaseAvailability();
        await ensureTestPresetPoolsLoaded(testPresetFormatSelect ? testPresetFormatSelect.value : 'double');
    }

    if (profile.logoFile || profile.logoRawUrl) {
        const candidates = resolveAssetCandidates(profile.logoFile, profile.logoRawUrl);
        loadLogoFromUrlCandidates(candidates, `${presetName}_logo.png`);
    }

    if (Array.isArray(profile.notes) && profile.notes.length > 0) {
        profile.notes.forEach(note => {
            createCustomTextBox({
                text: note.text || '',
                x: note.x || 80,
                y: note.y || 80,
                fontSize: parseInt(note.fontSize, 10) || 18,
                bold: note.bold !== undefined ? Boolean(note.bold) : true,
                italic: Boolean(note.italic),
                underline: Boolean(note.underline),
                align: note.align || 'left',
                fromPreset: true
            });
        });
    }

    updateGenerateButtonState();
}

if (presetSelect) {
    presetSelect.addEventListener('change', () => {
        applySelectedPreset(presetSelect.value);
    });
}

if (presetNumberInput) {
    presetNumberInput.addEventListener('input', () => {
        updatePresetDerivedFields();
    });
}

if (kurobraGameSelect) {
    kurobraGameSelect.addEventListener('change', () => {
        updatePresetDerivedFields();
    });
}

if (testPresetFormatSelect) {
    testPresetFormatSelect.addEventListener('change', async () => {
        if (presetSelect && presetSelect.value === 'テスト用') {
            updatePresetDerivedFields();
            await ensureTestPresetPoolsLoaded(testPresetFormatSelect.value);
            if (hasSessionBeenDrawnOrRestored) {
                renderSelectedPool();
            }
        }
    });
}

// === カスタム .bp プリセット読込＆作成 ===
if (loadPresetBtn && loadPresetFileInput) {
    loadPresetBtn.addEventListener('click', () => {
        loadPresetFileInput.value = '';
        loadPresetFileInput.click();
    });

    loadPresetFileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
            const rawText = await file.text();
            const parsed = JSON.parse(rawText);
            if (!parsed || typeof parsed !== 'object') {
                throw new Error('Invalid JSON');
            }

            if (presetSelect) presetSelect.value = '';
            setTestPresetLockState(false);
            if (kurobraGameWrapper) kurobraGameWrapper.classList.add('hidden');
            if (testPresetFormatWrapper) testPresetFormatWrapper.classList.add('hidden');
            if (presetNumberWrapper) presetNumberWrapper.classList.add('hidden');

            if (tournamentNameInput && (parsed.tournamentName || parsed.nameTemplate)) {
                tournamentNameInput.value = parsed.tournamentName || parsed.nameTemplate;
            }
            if (startggUrlInput && (parsed.bracketUrl || parsed.urlTemplate)) {
                startggUrlInput.value = parsed.bracketUrl || parsed.urlTemplate;
            }
            if (elimFormatSelect && parsed.elimFormat) {
                elimFormatSelect.value = parsed.elimFormat;
                updateElimFormatUiVisibility();
            }
            if (winnersAdvanceCount && parsed.winnersAdvance !== undefined && parsed.winnersAdvance !== '') {
                winnersAdvanceCount.value = String(parsed.winnersAdvance);
            }
            if (losersAdvanceCount && parsed.losersAdvance !== undefined && parsed.losersAdvance !== '') {
                losersAdvanceCount.value = String(parsed.losersAdvance);
            }
            if (targetPhaseInput && parsed.targetPhase !== undefined) {
                targetPhaseInput.value = String(parsed.targetPhase);
            }
            updateTargetPhaseAvailability();

            const boCfg = parsed.boConfig || parsed.boRule?.default || parsed.boRule?.sp || null;
            if (boCfg) applyBoConfigFromProfile(boCfg);

            if (parsed.logoDataUrl) {
                pendingLogoDataUrl = parsed.logoDataUrl;
                renderLogoToContainer(logoDisplayContainer, pendingLogoDataUrl);
                if (clearLogoBtn) clearLogoBtn.classList.remove('hidden');
                updateLogoFileNameDisplay(file.name);
            } else if (parsed.logoFile || parsed.logoRawUrl) {
                await loadLogoFromUrlCandidates(resolveAssetCandidates(parsed.logoFile, parsed.logoRawUrl), file.name);
            }

            if (Array.isArray(parsed.notes) && parsed.notes.length > 0) {
                clearPresetGeneratedTextBoxes();
                parsed.notes.forEach(note => {
                    createCustomTextBox({
                        text: note.text || '',
                        html: note.html || '',
                        x: Number(note.x) || 80,
                        y: Number(note.y) || 80,
                        fontSize: parseInt(note.fontSize, 10) || 18,
                        bold: Boolean(note.bold),
                        italic: Boolean(note.italic),
                        underline: Boolean(note.underline),
                        align: note.align || 'left',
                        fromPreset: true
                    });
                });
            }

            showInlineSuccess(
                presetLoadStatus,
                t(`プリセット「${file.name}」を読み込みました。`, `Loaded preset "${file.name}".`)
            );
            updateGenerateButtonState();
        } catch (err) {
            showInlineError(
                presetLoadStatus,
                t('プリセット(.bp)ファイルの形式が正しくありません。', 'Invalid preset (.bp) file format.')
            );
        }
    });
}

if (createPresetBtn) {
    createPresetBtn.addEventListener('click', () => {
        const enableChange = document.querySelector('input[name="change-mode"]:checked')?.value === 'yes';
        const wBoVal = winnersBoSelect?.value === 'custom' ? (winnersCustomInput?.value || '') : (winnersBoSelect?.value || '');
        const lBoVal = losersBoSelect?.value === 'custom' ? (losersCustomInput?.value || '') : (losersBoSelect?.value || '');

        const payload = {
            formatVersion: '1.0',
            createdAt: new Date().toISOString(),
            tournamentName: tournamentNameInput ? tournamentNameInput.value.trim() : '',
            bracketUrl: startggUrlInput ? startggUrlInput.value.trim() : '',
            elimFormat: getEffectiveElimFormat(),
            winnersAdvance: winnersAdvanceCount ? winnersAdvanceCount.value : '',
            losersAdvance: losersAdvanceCount ? losersAdvanceCount.value : '',
            targetPhase: targetPhaseInput ? targetPhaseInput.value.trim() : '',
            boConfig: {
                baseBo: getEffectiveBaseBo(),
                enableChange,
                wRound: winnersRoundSelect ? winnersRoundSelect.value : 'none',
                wBo: wBoVal,
                lRound: losersRoundSelect ? losersRoundSelect.value : 'none',
                lBo: lBoVal
            },
            logoDataUrl: pendingLogoDataUrl || '',
            notes: serializeCustomTextBoxes()
        };

        const rawBaseName = (payload.tournamentName || 'custom_preset')
            .replace(/[\\/:*?"<>|#\s]+/g, '_')
            .replace(/^_+|_+$/g, '') || 'custom_preset';
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${rawBaseName}.bp`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
}

// === Wave制プール名末尾「00」の自動整形 ===
function normalizePoolDisplayName(rawPoolName) {
    let s = String(rawPoolName || '').trim();
    if (!s) return 'Pool 1';
    if (!/^pool\b/i.test(s)) {
        if (/^[A-Za-z]+\d+00$/.test(s) || /^[1-9]\d*00$/.test(s)) {
            s = s.replace(/00$/, '');
        }
        return `Pool ${s}`;
    }
    const stripped = s.replace(/^pool\s*/i, '').trim();
    if (/^[A-Za-z]+\d+00$/.test(stripped) || /^[1-9]\d*00$/.test(stripped)) {
        return `Pool ${stripped.replace(/00$/, '')}`;
    }
    return s;
}

function sortPoolNamesNaturally(names) {
    return [...names].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }));
}

// === CSVパーサー ＆ プール適用 ===
function parseSeedingCsvText(csvText) {
    if (!verifySourceIdentifierIntegrity(csvText)) {
        return { blocked: true };
    }
    const parsed = Papa.parse(csvText, { header: false, skipEmptyLines: true });
    const rows = parsed.data || [];
    if (rows.length < 2) return null;

    const header = rows[0].map(c => String(c || '').trim().toLowerCase());
    const findCol = (keywords, fallbackIdx) => {
        for (let i = 0; i < header.length; i++) {
            if (keywords.some(k => header[i] === k || header[i].includes(k))) {
                return i;
            }
        }
        return fallbackIdx;
    };

    const phaseCol = findCol(['phase'], 0);
    const poolCol = findCol(['pool'], 2);
    const seedCol = findCol(['pool seed', 'seed'], 4);
    const fullTagCol = findCol(['player gamertag', 'gamertag', 'entrant name'], 12);
    const shortTagCol = findCol(['player short gamertag', 'short gamertag', 'short tag'], 13);

    const phasesMap = {};
    for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.length < 3) continue;
        const phaseName = String(row[phaseCol] || 'Main Phase').trim() || 'Main Phase';
        const rawPool = String(row[poolCol] || '1').trim() || '1';
        const poolName = normalizePoolDisplayName(rawPool);
        const seedNum = parseInt(String(row[seedCol] || '').trim(), 10);
        const fullTag = String(row[fullTagCol] || row[shortTagCol] || '').trim();
        const shortTag = String(row[shortTagCol] || fullTag).trim();

        if (!fullTag && !shortTag) continue;
        if (!phasesMap[phaseName]) phasesMap[phaseName] = {};
        if (!phasesMap[phaseName][poolName]) {
            phasesMap[phaseName][poolName] = {
                phaseName,
                playersRaw: []
            };
        }
        phasesMap[phaseName][poolName].playersRaw.push({
            seed: isNaN(seedNum) ? (phasesMap[phaseName][poolName].playersRaw.length + 1) : seedNum,
            fullGamerTag: fullTag || shortTag,
            shortGamerTag: shortTag || fullTag
        });
    }

    const builtPhases = {};
    Object.keys(phasesMap).forEach(phName => {
        builtPhases[phName] = {};
        Object.keys(phasesMap[phName]).forEach(pName => {
            const list = phasesMap[phName][pName].playersRaw;
            list.sort((a, b) => a.seed - b.seed);
            const playersByPoolSeed = {};
            const rosterList = [];
            list.forEach((p, idx) => {
                const normalizedSeed = idx + 1;
                playersByPoolSeed[normalizedSeed] = p.shortGamerTag;
                rosterList.push({
                    seed: normalizedSeed,
                    fullGamerTag: p.fullGamerTag,
                    shortGamerTag: p.shortGamerTag
                });
            });
            builtPhases[phName][pName] = {
                count: rosterList.length,
                phaseName: phName,
                playersByPoolSeed,
                rosterList,
                apiDqByMatchLabel: {},
                apiStreamByRoundIndex: {}
            };
        });
    });

    const phaseNames = Object.keys(builtPhases);
    if (phaseNames.length === 0) return null;
    return {
        pools: builtPhases[phaseNames[0]],
        phasesMap: builtPhases
    };
}

function applyParsedPoolsToUi(poolsObj, phasesMapObj = null, source = 'csv', preferredPoolName = '') {
    const rawNames = Object.keys(poolsObj || {});
    const nonEmptyNames = rawNames.filter(k => (poolsObj[k]?.count || 0) > 0);
    const invalidPools = nonEmptyNames.filter(k => {
        const c = poolsObj[k].count;
        return c < 6 || c > 48;
    });

    if (nonEmptyNames.length === 0) {
        poolsData = {};
        isCsvValid = false;
        if (poolSelectWrapper) poolSelectWrapper.classList.add('hidden');
        const msg = t('有効な参加者データが見つかりませんでした。', 'No valid entrant data found.');
        showInlineError(source === 'api' ? apiStatus : csvStatus, msg);
        updateGenerateButtonState();
        return false;
    }

    if (invalidPools.length > 0) {
        const sample = invalidPools.slice(0, 3).map(k => `${k}(${poolsObj[k].count}${t('人', 'p')})`).join(', ');
        poolsData = {};
        isCsvValid = false;
        if (poolSelectWrapper) poolSelectWrapper.classList.add('hidden');
        const msg = t(
            `対応人数外（5名以下または49名以上）のプールが含まれています: ${sample}\n1プールあたり6〜48名のデータをご利用ください。`,
            `Unsupported pool size (under 6 or over 48 players): ${sample}\nEach pool must have 6–48 players.`
        );
        showInlineError(source === 'api' ? apiStatus : csvStatus, msg);
        updateGenerateButtonState();
        return false;
    }

    const sortedNames = sortPoolNamesNaturally(nonEmptyNames);
    const cleanedPools = {};
    let minC = 999;
    let maxC = 0;
    sortedNames.forEach(name => {
        cleanedPools[name] = poolsObj[name];
        const c = poolsObj[name].count;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
    });

    poolsData = cleanedPools;
    minPoolPlayerCount = minC;
    maxPoolPlayerCount = maxC;
    isCsvValid = true;
    currentDataSource = source;

    if (phasesMapObj && phaseSelect && phaseSelectWrapper) {
        allPhasesCsvMap = phasesMapObj;
        const phKeys = Object.keys(phasesMapObj);
        if (phKeys.length > 1) {
            phaseSelect.innerHTML = '';
            phKeys.forEach(ph => {
                const opt = document.createElement('option');
                opt.value = ph;
                opt.textContent = ph;
                phaseSelect.appendChild(opt);
            });
            phaseSelectWrapper.classList.remove('hidden');
        } else {
            phaseSelectWrapper.classList.add('hidden');
        }
    }

    if (poolSelect && poolSelectWrapper) {
        poolSelect.innerHTML = '';
        sortedNames.forEach(name => {
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = IS_EN
                ? `${name} (${cleanedPools[name].count} players)`
                : `${name} (${cleanedPools[name].count}名)`;
            poolSelect.appendChild(opt);
        });
        if (preferredPoolName && cleanedPools[preferredPoolName]) {
            poolSelect.value = preferredPoolName;
        }
        poolSelectWrapper.classList.remove('hidden');
    }

    updateRecommendedPrintConfig(getEffectiveReferencePlayerCount(maxPoolPlayerCount), true);
    updateAdvanceOptionsAvailability();
    refreshRoundChangeSelectors();
    updateGenerateButtonState();
    return true;
}

if (csvUpload) {
    csvUpload.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) {
            updateCsvFileNameDisplay('');
            return;
        }
        updateCsvFileNameDisplay(file.name);
        hideInlineMessage(csvStatus);
        hideInlineMessage(apiStatus);
        try {
            const text = await file.text();
            const parsed = parseSeedingCsvText(text);
            if (parsed && parsed.blocked) {
                handleUnsupportedIdentifierError('csv');
                return;
            }
            if (!parsed) {
                showInlineError(csvStatus, t('CSVの読み込みに失敗しました。ファイル形式を確認してください。', 'Failed to parse CSV file. Please check the file format.'));
                return;
            }
            matchOverrides = {};
            const ok = applyParsedPoolsToUi(parsed.pools, parsed.phasesMap, 'csv');
            if (ok) {
                const poolCount = Object.keys(poolsData).length;
                showInlineSuccess(
                    csvStatus,
                    t(
                        `${poolCount}プール（${minPoolPlayerCount}〜${maxPoolPlayerCount}名）を読み込みました。`,
                        `Loaded ${poolCount} pool(s) (${minPoolPlayerCount}–${maxPoolPlayerCount} players).`
                    )
                );
                updateMatchOverridesSummaryUi();
            }
        } catch (err) {
            showInlineError(csvStatus, t('CSVファイルの読み取り中にエラーが発生しました。', 'Error reading CSV file.'));
        }
    });
}

// === start.gg API 連携 ===
async function callStartggGraphQL(token, query, variables = {}) {
    const maxRetries = 3;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        const res = await fetch('https://api.start.gg/gql/alpha', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ query, variables })
        });
        if (res.status === 429 && attempt < maxRetries - 1) {
            await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
            continue;
        }
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const json = await res.json();
        if (json.errors && json.errors.length > 0) {
            const msg = json.errors[0].message || 'GraphQL Error';
            if (/rate limit/i.test(msg) && attempt < maxRetries - 1) {
                await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
                continue;
            }
            throw new Error(msg);
        }
        return json.data;
    }
    throw new Error('Request failed after retries');
}

function parseStartggBracketUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    const slugMatch = s.match(/start\.gg\/(tournament\/[^/?#]+\/event\/[^/?#]+)/i);
    if (!slugMatch) return null;
    const bracketIdsMatch = s.match(/\/brackets\/(\d+)(?:\/(\d+))?/i);
    return {
        eventSlug: slugMatch[1],
        phaseId: bracketIdsMatch ? bracketIdsMatch[1] : null,
        phaseGroupId: bracketIdsMatch && bracketIdsMatch[2] ? bracketIdsMatch[2] : null
    };
}

async function fetchPhaseGroupsListFromStartgg(token, phaseId) {
    const allGroups = [];
    let page = 1;
    let totalPages = 1;
    const query = `
        query GetPhaseGroupsList($phaseId: ID!, $page: Int!) {
            phase(id: $phaseId) {
                id
                phaseGroups(query: { page: $page, perPage: 64 }) {
                    pageInfo {
                        totalPages
                    }
                    nodes {
                        id
                        displayIdentifier
                        bracketType
                    }
                }
            }
        }
    `;
    while (page <= totalPages) {
        const data = await callStartggGraphQL(token, query, { phaseId: Number(phaseId), page });
        const pg = data?.phase?.phaseGroups;
        if (!pg) break;
        if (Array.isArray(pg.nodes)) allGroups.push(...pg.nodes);
        totalPages = pg.pageInfo?.totalPages || 1;
        page++;
    }
    return allGroups;
}

async function fetchPhaseGroupSetsPage(token, groupId, page, perPage = 40) {
    const query = `
        query GetPhaseGroupSetsPage($groupId: ID!, $page: Int!, $perPage: Int!) {
            phaseGroup(id: $groupId) {
                id
                sets(page: $page, perPage: $perPage, sortType: STANDARD) {
                    pageInfo {
                        totalPages
                    }
                    nodes {
                        id
                        identifier
                        winnerId
                        displayScore
                        stream {
                            streamName
                        }
                        slots {
                            entrant {
                                id
                            }
                            standing {
                                stats {
                                    score {
                                        value
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    `;
    const data = await callStartggGraphQL(token, query, {
        groupId: Number(groupId),
        page,
        perPage
    });
    return data?.phaseGroup?.sets || { pageInfo: { totalPages: 1 }, nodes: [] };
}

async function fetchSinglePhaseGroupDetails(token, groupId) {
    const combinedQuery = `
        query GetSinglePhaseGroup($groupId: ID!) {
            phaseGroup(id: $groupId) {
                id
                displayIdentifier
                bracketType
                progressionsOut {
                    id
                    originOrder
                    originPlacement
                    placeholderName
                }
                seeds(query: { page: 1, perPage: 50 }) {
                    pageInfo {
                        total
                    }
                    nodes {
                        id
                        seedNum
                        entrant {
                            id
                            name
                            participants {
                                gamerTag
                                prefix
                            }
                        }
                    }
                }
                sets(page: 1, perPage: 40, sortType: STANDARD) {
                    pageInfo {
                        totalPages
                    }
                    nodes {
                        id
                        identifier
                        winnerId
                        displayScore
                        stream {
                            streamName
                        }
                        slots {
                            entrant {
                                id
                            }
                            standing {
                                stats {
                                    score {
                                        value
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    `;

    try {
        const data = await callStartggGraphQL(token, combinedQuery, { groupId: Number(groupId) });
        const gData = data?.phaseGroup;
        if (!gData) return null;

        const allSets = Array.isArray(gData.sets?.nodes) ? [...gData.sets.nodes] : [];
        const totalSetPages = gData.sets?.pageInfo?.totalPages || 1;
        for (let p = 2; p <= totalSetPages; p++) {
            const extraSets = await fetchPhaseGroupSetsPage(token, groupId, p, 40);
            if (Array.isArray(extraSets.nodes)) allSets.push(...extraSets.nodes);
        }

        return {
            id: gData.id,
            displayIdentifier: gData.displayIdentifier,
            bracketType: gData.bracketType,
            progressionsOut: gData.progressionsOut || [],
            seedTotal: gData.seeds?.pageInfo?.total || 0,
            seedNodes: gData.seeds?.nodes || [],
            setNodes: allSets
        };
    } catch (err) {
        // 万が一単一リクエストでも complexity 超過した場合は seeds と sets を完全分離して取得
        if (!/complexity/i.test(String(err?.message || ''))) {
            throw err;
        }
        const seedsOnlyQuery = `
            query GetPhaseGroupSeedsOnly($groupId: ID!) {
                phaseGroup(id: $groupId) {
                    id
                    displayIdentifier
                    bracketType
                    progressionsOut {
                        id
                        originOrder
                        originPlacement
                        placeholderName
                    }
                    seeds(query: { page: 1, perPage: 50 }) {
                        pageInfo {
                            total
                        }
                        nodes {
                            id
                            seedNum
                            entrant {
                                id
                                name
                                participants {
                                    gamerTag
                                    prefix
                                }
                            }
                        }
                    }
                }
            }
        `;
        const sData = await callStartggGraphQL(token, seedsOnlyQuery, { groupId: Number(groupId) });
        const gData = sData?.phaseGroup;
        if (!gData) return null;

        const allSets = [];
        let page = 1;
        let totalPages = 1;
        while (page <= totalPages) {
            const setPage = await fetchPhaseGroupSetsPage(token, groupId, page, 25);
            if (Array.isArray(setPage.nodes)) allSets.push(...setPage.nodes);
            totalPages = setPage.pageInfo?.totalPages || 1;
            page++;
        }

        return {
            id: gData.id,
            displayIdentifier: gData.displayIdentifier,
            bracketType: gData.bracketType,
            progressionsOut: gData.progressionsOut || [],
            seedTotal: gData.seeds?.pageInfo?.total || 0,
            seedNodes: gData.seeds?.nodes || [],
            setNodes: allSets
        };
    }
}

async function fetchPhaseDetailsFromStartgg(token, phaseObj, targetGroupId = null) {
    let groups = Array.isArray(phaseObj.phaseGroups?.nodes) ? phaseObj.phaseGroups.nodes.slice() : [];
    if (groups.length === 0) {
        showInlineInfo(apiStatus, t('⏳ プール一覧を取得中...', '⏳ Loading pool list...'));
        groups = await fetchPhaseGroupsListFromStartgg(token, phaseObj.id);
        phaseObj.phaseGroups = { nodes: groups };
    }
    if (groups.length === 0) {
        throw new Error(t('対象フェーズにプールが見つかりませんでした。', 'No pools found in the selected phase.'));
    }

    groups.sort((a, b) => String(a.displayIdentifier || '').localeCompare(String(b.displayIdentifier || ''), undefined, { numeric: true }));

    // StreamQueue から setId -> streamName マップ構築
    const queueStreamBySetId = {};
    (tournamentStreamQueueList || []).forEach(sq => {
        const sName = sq?.stream?.streamName || '';
        if (!sName) return;
        (sq.sets || []).forEach(st => {
            if (st && st.id) queueStreamBySetId[String(st.id)] = sName;
        });
    });

    const CONCURRENCY = 2;
    const fetchedPools = {};
    let preferredPoolName = '';
    let completedCount = 0;

    for (let i = 0; i < groups.length; i += CONCURRENCY) {
        const batch = groups.slice(i, i + CONCURRENCY);
        showInlineInfo(
            apiStatus,
            t(
                `⏳ start.ggからプール情報を取得中... (${Math.min(i + batch.length, groups.length)} / ${groups.length})`,
                `⏳ Fetching pools from start.gg... (${Math.min(i + batch.length, groups.length)} / ${groups.length})`
            )
        );

        const batchResults = await Promise.all(
            batch.map(g => fetchSinglePhaseGroupDetails(token, g.id))
        );

        batchResults.forEach((gData, idx) => {
            completedCount++;
            if (!gData) return;

            const g = batch[idx];
            const poolName = normalizePoolDisplayName(gData.displayIdentifier || String(g.id));
            if (targetGroupId && String(gData.id) === String(targetGroupId)) {
                preferredPoolName = poolName;
            }

            const seedNodes = (gData.seedNodes || []).filter(n => n && n.entrant);
            seedNodes.sort((a, b) => {
                const sa = Number(a.seedNum || 9999);
                const sb = Number(b.seedNum || 9999);
                return sa - sb;
            });

            const playersByPoolSeed = {};
            const rosterList = [];
            seedNodes.forEach((sNode, sIdx) => {
                const normalizedSeed = sIdx + 1;
                const participant = sNode.entrant?.participants?.[0] || null;
                const rawEntrantName = String(sNode.entrant?.name || '').trim();
                const shortTag = String(participant?.gamerTag || '').trim()
                    || rawEntrantName.replace(/^[^|｜]+[|｜]\s*/, '').trim()
                    || rawEntrantName;
                const fullTag = participant?.prefix
                    ? `${participant.prefix} | ${shortTag}`
                    : (rawEntrantName || shortTag);

                playersByPoolSeed[normalizedSeed] = shortTag;
                rosterList.push({
                    seed: normalizedSeed,
                    fullGamerTag: fullTag,
                    shortGamerTag: shortTag
                });
            });

            const apiDqByMatchLabel = {};
            const apiStreamByRoundIndex = {};

            (gData.setNodes || []).forEach(st => {
                if (!st) return;
                const idUpper = String(st.identifier || '').trim().toUpperCase();
                if (!idUpper) return;

                // 配信台検出 (set.stream または tournament.streamQueue)
                const streamName = st.stream?.streamName || queueStreamBySetId[String(st.id)] || '';
                if (streamName) {
                    apiStreamByRoundIndex[`id_${idUpper}`] = {
                        enabled: true,
                        channel: streamName
                    };
                }

                // 事前DQ検出 (score.value === -1 または displayScore === 'DQ')
                const slots = Array.isArray(st.slots) ? st.slots : [];
                let dqP1 = false;
                let dqP2 = false;
                if (slots[0]) {
                    const sc0 = slots[0].standing?.stats?.score?.value;
                    if (sc0 === -1) dqP1 = true;
                }
                if (slots[1]) {
                    const sc1 = slots[1].standing?.stats?.score?.value;
                    if (sc1 === -1) dqP2 = true;
                }
                if (!dqP1 && !dqP2 && String(st.displayScore || '').trim().toUpperCase() === 'DQ' && st.winnerId) {
                    const e0 = slots[0]?.entrant?.id;
                    const e1 = slots[1]?.entrant?.id;
                    if (e0 && String(e0) === String(st.winnerId)) dqP2 = true;
                    else if (e1 && String(e1) === String(st.winnerId)) dqP1 = true;
                }
                if (dqP1 || dqP2) {
                    apiDqByMatchLabel[idUpper] = { dqP1, dqP2 };
                }
            });

            // 51人以上のプールが存在する場合も正確な人数上限エラーを出せるよう total を反映
            const actualCount = Math.max(rosterList.length, Number(gData.seedTotal || 0));

            fetchedPools[poolName] = {
                count: actualCount,
                phaseName: phaseObj.name || '',
                bracketType: gData.bracketType || phaseObj.bracketType || 'DOUBLE_ELIMINATION',
                progressionsOut: gData.progressionsOut || [],
                playersByPoolSeed,
                rosterList,
                apiDqByMatchLabel,
                apiStreamByRoundIndex
            };
        });

        if (i + CONCURRENCY < groups.length) {
            await new Promise(r => setTimeout(r, 120));
        }
    }

    return { fetchedPools, preferredPoolName };
}

function autoConfigureFromStartggPhase(phaseObj, fetchedPools) {
    const validPoolList = Object.values(fetchedPools).filter(p => p.count >= 6 && p.count <= 48);
    if (validPoolList.length === 0) return '';

    const samplePool = validPoolList[0];
    const bType = String(samplePool.bracketType || phaseObj.bracketType || 'DOUBLE_ELIMINATION').toUpperCase();
    const isSingle = bType.includes('SINGLE');

    if (elimFormatSelect && !(presetSelect && presetSelect.value === 'テスト用')) {
        elimFormatSelect.value = isSingle ? 'single' : 'double';
        updateElimFormatUiVisibility();
    }

    // progressionsOut から通過人数を検出し、次フェーズ名を event.phases (phaseOrder) から自動検出
    const progs = Array.isArray(samplePool.progressionsOut) ? samplePool.progressionsOut : [];
    const totalAdvance = progs.length;

    let detectedW = 0;
    let detectedL = 0;

    if (totalAdvance === 0) {
        detectedW = 0;
        detectedL = 0;
    } else if (isSingle) {
        const allowedW = [1, 2, 4, 8];
        detectedW = allowedW.reduce((prev, curr) => Math.abs(curr - totalAdvance) < Math.abs(prev - totalAdvance) ? curr : prev, 1);
        detectedL = 0;
    } else {
        const wFromName = progs.filter(p => /\bwinners\b/i.test(String(p?.placeholderName || ''))).length;
        const lFromName = progs.filter(p => /\blosers\b/i.test(String(p?.placeholderName || ''))).length;
        if (wFromName > 0 && (wFromName + lFromName === totalAdvance)) {
            const allowedW = [1, 2, 4, 8];
            const allowedL = [1, 2, 4, 8, 16];
            detectedW = allowedW.reduce((prev, curr) => Math.abs(curr - wFromName) < Math.abs(prev - wFromName) ? curr : prev, 1);
            detectedL = allowedL.reduce((prev, curr) => Math.abs(curr - lFromName) < Math.abs(prev - lFromName) ? curr : prev, 1);
        } else {
            const pairMap = {
                2: [1, 1],
                3: [1, 2],
                4: [2, 2],
                6: [2, 4],
                8: [4, 4],
                12: [4, 8],
                16: [8, 8],
                24: [8, 16]
            };
            if (pairMap[totalAdvance]) {
                [detectedW, detectedL] = pairMap[totalAdvance];
            } else {
                detectedW = Math.min(8, Math.pow(2, Math.floor(Math.log2(Math.max(1, totalAdvance / 2)))));
                detectedL = Math.min(16, Math.max(1, totalAdvance - detectedW));
            }
        }
    }

    // 通過先フェーズ名を event.phases の次フェーズ（phaseOrder 昇順・下位トナメ除外）から自動検出
    let detectedDestPhaseName = '';
    if ((detectedW > 0 || detectedL > 0) && Array.isArray(startggPhasesList) && startggPhasesList.length > 1) {
        const currOrder = Number(phaseObj?.phaseOrder);
        const currIdx = startggPhasesList.findIndex(p => String(p.id) === String(phaseObj?.id));
        let laterPhases = [];
        if (!isNaN(currOrder)) {
            laterPhases = startggPhasesList
                .filter(p => String(p.id) !== String(phaseObj?.id) && Number(p.phaseOrder) > currOrder)
                .sort((a, b) => Number(a.phaseOrder) - Number(b.phaseOrder));
        }
        if (laterPhases.length === 0 && currIdx >= 0) {
            laterPhases = startggPhasesList.slice(currIdx + 1);
        }
        if (laterPhases.length > 0) {
            const nonSidePhase = laterPhases.find(p => !/(bクラス|b\s*class|amateur|アマチュア|下位|redemption|ladder)/i.test(String(p.name || '')));
            detectedDestPhaseName = (nonSidePhase || laterPhases[0])?.name || '';
        }
    }

    if (winnersAdvanceCount) winnersAdvanceCount.value = String(detectedW);
    if (losersAdvanceCount && !isSingle) losersAdvanceCount.value = String(detectedL);
    if (targetPhaseInput) {
        if (detectedDestPhaseName) {
            targetPhaseInput.value = detectedDestPhaseName;
        } else if (detectedW === 0 && detectedL === 0) {
            targetPhaseInput.value = '';
        }
    }

    updateTargetPhaseAvailability();
    refreshRoundChangeSelectors();
    updateGenerateButtonState();

    const fmtLabel = isSingle ? 'Single' : 'Double';
    const advLabel = (detectedW === 0 && detectedL === 0)
        ? 'Final'
        : (isSingle ? `W${detectedW}` : `W${detectedW} / L${detectedL}`);
    return `${fmtLabel} / ${advLabel}${detectedDestPhaseName ? ` → ${detectedDestPhaseName}` : ''}`;
}

async function handleStartggFetch() {
    hideInlineMessage(tokenErrorMsg);
    hideInlineMessage(urlErrorMsg);
    hideInlineMessage(apiStatus);
    hideInlineMessage(csvStatus);

    const token = startggTokenInput ? startggTokenInput.value.trim() : '';
    const urlStr = startggUrlInput ? startggUrlInput.value.trim() : '';

    if (!token || !isTokenFormatValid(token)) {
        showInlineError(tokenErrorMsg, t('有効な start.gg API token を入力してください。', 'Please enter a valid start.gg API token.'));
        return;
    }
    if (!verifySourceIdentifierIntegrity(urlStr)) {
        handleUnsupportedIdentifierError('url');
        return;
    }
    const parsedUrl = parseStartggBracketUrl(urlStr);
    if (!parsedUrl) {
        showInlineError(urlErrorMsg, t('有効な start.gg のイベント／ブラケットURLを入力してください。', 'Please enter a valid start.gg event or bracket URL.'));
        return;
    }

    if (fetchStartggBtn) fetchStartggBtn.disabled = true;
    showInlineInfo(apiStatus, t('⏳ start.ggへ接続しています...', '⏳ Connecting to start.gg...'));

    try {
        const eventQueryWithQueue = `
            query GetEventOverview($slug: String!) {
                event(slug: $slug) {
                    id
                    name
                    tournament {
                        id
                        name
                        streams {
                            streamName
                        }
                        streamQueue {
                            stream {
                                streamName
                            }
                            sets {
                                id
                            }
                        }
                    }
                    phases {
                        id
                        name
                        phaseOrder
                        bracketType
                    }
                }
            }
        `;
        const eventQueryLite = `
            query GetEventOverviewLite($slug: String!) {
                event(slug: $slug) {
                    id
                    name
                    tournament {
                        id
                        name
                        streams {
                            streamName
                        }
                    }
                    phases {
                        id
                        name
                        phaseOrder
                        bracketType
                    }
                }
            }
        `;
        let data = null;
        try {
            data = await callStartggGraphQL(token, eventQueryWithQueue, { slug: parsedUrl.eventSlug });
        } catch (overviewErr) {
            if (/complexity/i.test(String(overviewErr?.message || ''))) {
                data = await callStartggGraphQL(token, eventQueryLite, { slug: parsedUrl.eventSlug });
            } else {
                throw overviewErr;
            }
        }
        const ev = data?.event;
        if (!ev) {
            throw new Error(t('イベントが見つかりませんでした。URLとトークンを確認してください。', 'Event not found. Check your URL and API token.'));
        }
        if (!verifySourceIdentifierIntegrity(ev.tournament?.name || '') || !verifySourceIdentifierIntegrity(ev.name || '')) {
            handleUnsupportedIdentifierError('api');
            return;
        }

        if (tournamentNameInput && !tournamentNameInput.value.trim() && ev.tournament?.name) {
            tournamentNameInput.value = ev.tournament.name;
        }

        tournamentStreamsList = (ev.tournament?.streams || []).map(s => s?.streamName).filter(Boolean);
        tournamentStreamQueueList = ev.tournament?.streamQueue || [];
        startggPhasesList = ev.phases || [];
        currentTargetGroupIdFromUrl = parsedUrl.phaseGroupId;

        if (startggPhasesList.length === 0) {
            throw new Error(t('イベント内にフェーズが見つかりませんでした。', 'No phases found in this event.'));
        }

        let targetPhase = startggPhasesList[0];
        if (parsedUrl.phaseId) {
            const matched = startggPhasesList.find(p => String(p.id) === String(parsedUrl.phaseId));
            if (matched) targetPhase = matched;
        }

        if (phaseSelect && phaseSelectWrapper) {
            phaseSelect.innerHTML = '';
            startggPhasesList.forEach(p => {
                const opt = document.createElement('option');
                opt.value = String(p.id);
                opt.textContent = p.name || `Phase ${p.id}`;
                phaseSelect.appendChild(opt);
            });
            phaseSelect.value = String(targetPhase.id);
            phaseSelectWrapper.classList.toggle('hidden', startggPhasesList.length <= 1);
        }

        matchOverrides = {};
        const { fetchedPools, preferredPoolName } = await fetchPhaseDetailsFromStartgg(token, targetPhase, currentTargetGroupIdFromUrl);
        const ok = applyParsedPoolsToUi(fetchedPools, null, 'api', preferredPoolName);
        if (ok) {
            lastAutoConfigSummary = autoConfigureFromStartggPhase(targetPhase, fetchedPools);
            const poolCount = Object.keys(poolsData).length;
            showInlineSuccess(
                apiStatus,
                t(
                    `${poolCount}プールを取得しました（${lastAutoConfigSummary}）`,
                    `Fetched ${poolCount} pool(s) (${lastAutoConfigSummary})`
                )
            );
            updateMatchOverridesSummaryUi();
        }
    } catch (err) {
        showInlineError(apiStatus, `${t('データ取得に失敗しました: ', 'Fetch failed: ')}${err.message || err}`);
    } finally {
        if (fetchStartggBtn) fetchStartggBtn.disabled = false;
        updateGenerateButtonState();
    }
}

if (fetchStartggBtn) {
    fetchStartggBtn.addEventListener('click', handleStartggFetch);
}

if (phaseSelect) {
    phaseSelect.addEventListener('change', async () => {
        if (currentDataSource === 'csv' && allPhasesCsvMap[phaseSelect.value]) {
            matchOverrides = {};
            applyParsedPoolsToUi(allPhasesCsvMap[phaseSelect.value], null, 'csv');
            updateMatchOverridesSummaryUi();
            return;
        }
        if (currentDataSource === 'api' && startggPhasesList.length > 0) {
            const targetPhase = startggPhasesList.find(p => String(p.id) === String(phaseSelect.value));
            const token = startggTokenInput ? startggTokenInput.value.trim() : '';
            if (targetPhase && token) {
                try {
                    matchOverrides = {};
                    const { fetchedPools } = await fetchPhaseDetailsFromStartgg(token, targetPhase, null);
                    if (applyParsedPoolsToUi(fetchedPools, null, 'api')) {
                        lastAutoConfigSummary = autoConfigureFromStartggPhase(targetPhase, fetchedPools);
                        showInlineSuccess(
                            apiStatus,
                            t(`フェーズ「${targetPhase.name}」を取得しました（${lastAutoConfigSummary}）`, `Loaded phase "${targetPhase.name}" (${lastAutoConfigSummary})`)
                        );
                        updateMatchOverridesSummaryUi();
                    }
                } catch (err) {
                    showInlineError(apiStatus, err.message || String(err));
                }
            }
        }
    });
}

if (poolSelect) {
    poolSelect.addEventListener('change', () => {
        const refCount = getEffectiveReferencePlayerCount(24);
        updateRecommendedPrintConfig(refCount, false);
        refreshRoundChangeSelectors();
        if (hasSessionBeenDrawnOrRestored) {
            renderSelectedPool();
        }
    });
}

// === トーナメント形式・通過人数・Bo数コントロール ===
function updateElimFormatUiVisibility() {
    const isSingle = getEffectiveElimFormat() === 'single';
    if (losersAdvanceWrapper) losersAdvanceWrapper.classList.toggle('hidden', isSingle);
    if (losersRoundChangeBlock) losersRoundChangeBlock.classList.toggle('hidden', isSingle);
    updateTargetPhaseAvailability();
    updateAdvanceOptionsAvailability();
    refreshRoundChangeSelectors();
}

function updateAdvanceOptionsAvailability() {
    const isSingle = getEffectiveElimFormat() === 'single';
    const refMin = isCsvValid ? minPoolPlayerCount : 48;

    if (winnersAdvanceCount) {
        Array.from(winnersAdvanceCount.options).forEach(opt => {
            if (!opt.value) return;
            const v = Number(opt.value);
            const disabled = v > 0 && v * 2 > refMin;
            opt.disabled = disabled;
        });
    }
    if (losersAdvanceCount && !isSingle) {
        Array.from(losersAdvanceCount.options).forEach(opt => {
            if (!opt.value) return;
            const v = Number(opt.value);
            const disabled = v > 0 && v * 2 > refMin;
            opt.disabled = disabled;
        });
    }
}

function updateTargetPhaseAvailability() {
    const isSingle = getEffectiveElimFormat() === 'single';
    const wVal = winnersAdvanceCount ? winnersAdvanceCount.value : '';
    const lVal = losersAdvanceCount ? losersAdvanceCount.value : '';
    const isGfMode = (!isSingle && wVal === '0' && lVal === '0') || (isSingle && wVal === '0');

    if (targetPhaseInput) {
        targetPhaseInput.disabled = isGfMode;
        targetPhaseInput.classList.toggle('bg-gray-100', isGfMode);
        targetPhaseInput.classList.toggle('text-gray-400', isGfMode);
    }
}

function handleAdvanceCountChanged(changedSide) {
    const isSingle = getEffectiveElimFormat() === 'single';
    const isTest = presetSelect && presetSelect.value === 'テスト用';

    if (!isSingle && winnersAdvanceCount && losersAdvanceCount) {
        const wVal = winnersAdvanceCount.value;
        const lVal = losersAdvanceCount.value;
        if (changedSide === 'W') {
            if (wVal === '0') {
                losersAdvanceCount.value = '0';
            } else if (wVal !== '' && (lVal === '0' || lVal === '')) {
                losersAdvanceCount.value = '1';
            }
        } else if (changedSide === 'L') {
            if (lVal === '0') {
                winnersAdvanceCount.value = '0';
            } else if (lVal !== '' && (wVal === '0' || wVal === '')) {
                winnersAdvanceCount.value = '1';
            }
        }
    }

    updateTargetPhaseAvailability();

    const wNum = Number(winnersAdvanceCount?.value || 0);
    const lNum = isSingle ? 0 : Number(losersAdvanceCount?.value || 0);
    if (isTest && (wNum > 0 || lNum > 0) && targetPhaseInput && !targetPhaseInput.value.trim()) {
        targetPhaseInput.value = 'Day2 / TOP192';
    }

    refreshRoundChangeSelectors();
    updateGenerateButtonState();
}

if (elimFormatSelect) {
    elimFormatSelect.addEventListener('change', () => {
        updateElimFormatUiVisibility();
        updateGenerateButtonState();
    });
}
if (winnersAdvanceCount) {
    winnersAdvanceCount.addEventListener('change', () => handleAdvanceCountChanged('W'));
}
if (losersAdvanceCount) {
    losersAdvanceCount.addEventListener('change', () => handleAdvanceCountChanged('L'));
}
if (targetPhaseInput) {
    targetPhaseInput.addEventListener('input', updateGenerateButtonState);
}

// === 基本最大セット数 (Bo) & カスタム奇数 ===
function getEffectiveBaseBo() {
    if (!baseBoSelect) return '';
    if (baseBoSelect.value === '3' || baseBoSelect.value === '5') return baseBoSelect.value;
    if (baseBoSelect.value === 'custom' && isCustomBoConfirmed && baseBoValue) return baseBoValue;
    return '';
}

if (baseBoSelect) {
    baseBoSelect.addEventListener('change', () => {
        const val = baseBoSelect.value;
        if (val === 'custom') {
            isCustomBoConfirmed = false;
            baseBoValue = '';
            if (customBoContainer) customBoContainer.classList.remove('hidden');
            if (customBoConfirmArea) customBoConfirmArea.classList.add('hidden');
            hideInlineMessage(customBoError);
        } else {
            baseBoValue = val;
            isCustomBoConfirmed = false;
            if (customBoContainer) customBoContainer.classList.add('hidden');
        }
        updateGenerateButtonState();
    });
}

if (customBoApplyBtn) {
    customBoApplyBtn.addEventListener('click', () => {
        hideInlineMessage(customBoError);
        const raw = parseInt(customBoInput ? customBoInput.value : '', 10);
        if (isNaN(raw) || raw < 1 || raw % 2 === 0 || raw > 99) {
            showInlineError(customBoError, t('1〜99の半角奇数を入力してください（例: 7）。', 'Please enter an odd number between 1 and 99 (e.g. 7).'));
            if (customBoConfirmArea) customBoConfirmArea.classList.add('hidden');
            return;
        }
        const ft = Math.floor(raw / 2) + 1;
        if (customBoConfirmText) {
            customBoConfirmText.textContent = t(
                `Bo${raw}（${ft}本先取）で設定しますか？`,
                `Set base format to Bo${raw} (First to ${ft})?`
            );
        }
        if (customBoConfirmArea) customBoConfirmArea.classList.remove('hidden');
    });
}

if (customBoConfirmYes) {
    customBoConfirmYes.addEventListener('click', () => {
        const raw = parseInt(customBoInput ? customBoInput.value : '', 10);
        if (!isNaN(raw) && raw >= 1 && raw % 2 === 1) {
            baseBoValue = String(raw);
            isCustomBoConfirmed = true;
            if (customBoConfirmArea) customBoConfirmArea.classList.add('hidden');
            showInlineSuccess(customBoError, t(`Bo${raw} を確定しました。`, `Confirmed Bo${raw}.`));
            updateGenerateButtonState();
        }
    });
}

if (customBoConfirmNo) {
    customBoConfirmNo.addEventListener('click', () => {
        baseBoValue = '';
        isCustomBoConfirmed = false;
        if (customBoInput) customBoInput.value = '';
        if (customBoConfirmArea) customBoConfirmArea.classList.add('hidden');
        hideInlineMessage(customBoError);
        updateGenerateButtonState();
    });
}

// === ラウンド途中Bo変更 ===
function refreshRoundChangeSelectors() {
    const refCount = getEffectiveReferencePlayerCount(24);
    const isSingle = getEffectiveElimFormat() === 'single';
    const wNum = Number(winnersAdvanceCount?.value || 0);
    const lNum = isSingle ? 0 : Number(losersAdvanceCount?.value || 0);

    const active = typeof computeActiveRounds === 'function'
        ? computeActiveRounds(refCount, isSingle, wNum, lNum)
        : { winnersRounds: [], losersRounds: [] };

    currentActiveWinnersRounds = active.winnersRounds || [];
    currentActiveLosersRounds = active.losersRounds || [];

    if (winnersRoundSelect) {
        const prev = winnersRoundSelect.value;
        winnersRoundSelect.innerHTML = '';
        const noneOpt = document.createElement('option');
        noneOpt.value = 'none';
        noneOpt.textContent = t('勝者側は変更しない', 'Do not change Winners');
        winnersRoundSelect.appendChild(noneOpt);
        currentActiveWinnersRounds.forEach(rName => {
            const opt = document.createElement('option');
            opt.value = rName;
            opt.textContent = IS_EN ? `${rName} onwards` : `${rName} 以降`;
            winnersRoundSelect.appendChild(opt);
        });
        if (Array.from(winnersRoundSelect.options).some(o => o.value === prev)) {
            winnersRoundSelect.value = prev;
        }
    }

    if (losersRoundSelect) {
        const prev = losersRoundSelect.value;
        losersRoundSelect.innerHTML = '';
        const noneOpt = document.createElement('option');
        noneOpt.value = 'none';
        noneOpt.textContent = t('敗者側は変更しない', 'Do not change Losers');
        losersRoundSelect.appendChild(noneOpt);
        currentActiveLosersRounds.forEach(rName => {
            const opt = document.createElement('option');
            opt.value = rName;
            opt.textContent = IS_EN ? `${rName} onwards` : `${rName} 以降`;
            losersRoundSelect.appendChild(opt);
        });
        if (Array.from(losersRoundSelect.options).some(o => o.value === prev)) {
            losersRoundSelect.value = prev;
        }
    }
}

changeModeRadios.forEach(radio => {
    radio.addEventListener('change', () => {
        const isYes = document.querySelector('input[name="change-mode"]:checked')?.value === 'yes';
        if (roundChangeContainer) roundChangeContainer.classList.toggle('hidden', !isYes);
        refreshRoundChangeSelectors();
        updateGenerateButtonState();
    });
});

if (winnersBoSelect) {
    winnersBoSelect.addEventListener('change', () => {
        if (winnersCustomInput) winnersCustomInput.classList.toggle('hidden', winnersBoSelect.value !== 'custom');
        hideInlineMessage(winnersCustomError);
        updateGenerateButtonState();
    });
}
if (losersBoSelect) {
    losersBoSelect.addEventListener('change', () => {
        if (losersCustomInput) losersCustomInput.classList.toggle('hidden', losersBoSelect.value !== 'custom');
        hideInlineMessage(losersCustomError);
        updateGenerateButtonState();
    });
}
if (winnersCustomInput) winnersCustomInput.addEventListener('input', updateGenerateButtonState);
if (losersCustomInput) losersCustomInput.addEventListener('input', updateGenerateButtonState);
if (winnersRoundSelect) winnersRoundSelect.addEventListener('change', updateGenerateButtonState);
if (losersRoundSelect) losersRoundSelect.addEventListener('change', updateGenerateButtonState);

// 指定ラウンドの [BoX] 文字列取得（bracket-engine.js から呼ばれる）
function getBoStringForRound(side, roundName, playerCount) {
    const base = getEffectiveBaseBo() || '3';
    const isChange = document.querySelector('input[name="change-mode"]:checked')?.value === 'yes';
    if (!isChange) return `[Bo${base}]`;

    const isSingle = getEffectiveElimFormat() === 'single';
    const wNum = Number(winnersAdvanceCount?.value || 0);
    const lNum = isSingle ? 0 : Number(losersAdvanceCount?.value || 0);
    const active = typeof computeActiveRounds === 'function'
        ? computeActiveRounds(playerCount, isSingle, wNum, lNum)
        : { winnersRounds: currentActiveWinnersRounds, losersRounds: currentActiveLosersRounds };

    if (side === 'W') {
        const startRound = winnersRoundSelect ? winnersRoundSelect.value : 'none';
        if (startRound && startRound !== 'none') {
            const list = active.winnersRounds || [];
            const startIdx = list.indexOf(startRound);
            const currIdx = list.indexOf(roundName);
            if (startIdx !== -1 && currIdx >= startIdx) {
                const bo = winnersBoSelect?.value === 'custom'
                    ? (winnersCustomInput?.value || base)
                    : (winnersBoSelect?.value || base);
                return `[Bo${bo}]`;
            }
        }
    } else if (side === 'L') {
        const startRound = losersRoundSelect ? losersRoundSelect.value : 'none';
        if (startRound && startRound !== 'none') {
            const list = active.losersRounds || [];
            const startIdx = list.indexOf(startRound);
            const currIdx = list.indexOf(roundName);
            if (startIdx !== -1 && currIdx >= startIdx) {
                const bo = losersBoSelect?.value === 'custom'
                    ? (losersCustomInput?.value || base)
                    : (losersBoSelect?.value || base);
                return `[Bo${bo}]`;
            }
        }
    }

    return `[Bo${base}]`;
}

// === 描画ボタンの有効/無効状態チェック ===
function updateGenerateButtonState() {
    if (!generateBtn) return;

    const isTest = presetSelect && presetSelect.value === 'テスト用';
    const elimFmt = getEffectiveElimFormat();
    const isSingle = elimFmt === 'single';
    const wVal = winnersAdvanceCount ? winnersAdvanceCount.value : '';
    const lVal = losersAdvanceCount ? losersAdvanceCount.value : '';
    const isGfMode = (!isSingle && wVal === '0' && lVal === '0') || (isSingle && wVal === '0');
    const effBaseBo = getEffectiveBaseBo();
    const targetPhaseOk = isGfMode || isTest || Boolean(targetPhaseInput && targetPhaseInput.value.trim());

    let changeOk = true;
    const isChange = document.querySelector('input[name="change-mode"]:checked')?.value === 'yes';
    if (isChange) {
        if (winnersRoundSelect && winnersRoundSelect.value !== 'none' && winnersBoSelect?.value === 'custom') {
            const v = parseInt(winnersCustomInput?.value || '', 10);
            if (isNaN(v) || v < 1 || v % 2 === 0) changeOk = false;
        }
        if (!isSingle && losersRoundSelect && losersRoundSelect.value !== 'none' && losersBoSelect?.value === 'custom') {
            const v = parseInt(losersCustomInput?.value || '', 10);
            if (isNaN(v) || v < 1 || v % 2 === 0) changeOk = false;
        }
    }

    const canGenerate = Boolean(
        isCsvValid &&
        Object.keys(poolsData).length > 0 &&
        elimFmt &&
        wVal !== '' &&
        (isSingle || lVal !== '') &&
        effBaseBo &&
        targetPhaseOk &&
        changeOk
    );

    generateBtn.disabled = !canGenerate;
    if (canGenerate) {
        generateBtn.className = 'w-full shrink-0 bg-[#DB2777] hover:bg-pink-700 text-white px-4 py-2 rounded shadow transition font-bold text-sm cursor-pointer';
    } else {
        generateBtn.className = 'w-full shrink-0 bg-gray-300 text-gray-500 px-4 py-2 rounded shadow transition font-bold text-sm cursor-not-allowed';
    }
}

// === 印刷オプション推奨設定の自動最適化 ===
function updateRecommendedPrintConfig(playerCount, applyAutomatically = false) {
    if (playerCount <= 12) {
        recommendedPrintConfig = {
            size: 'A4',
            orientation: 'landscape',
            margin: 'standard',
            reason: t('6〜12人 トーナメントの推奨設定', 'Recommended for 6–12 players')
        };
    } else if (playerCount <= 24) {
        recommendedPrintConfig = {
            size: 'A3',
            orientation: 'landscape',
            margin: 'standard',
            reason: t('13〜24人 トーナメントの推奨設定', 'Recommended for 13–24 players')
        };
    } else {
        recommendedPrintConfig = {
            size: 'A3',
            orientation: 'portrait',
            margin: 'standard',
            reason: t('25〜48人 トーナメントの推奨設定', 'Recommended for 25–48 players')
        };
    }

    if (printRecReasonText) printRecReasonText.textContent = `💡 ${recommendedPrintConfig.reason}`;
    if (recSizeBadge) recSizeBadge.textContent = t(`★推奨: ${recommendedPrintConfig.size}`, `★Rec: ${recommendedPrintConfig.size}`);
    if (recOrientationBadge) {
        const oriLabel = recommendedPrintConfig.orientation === 'portrait'
            ? t('縦', 'Portrait')
            : t('横', 'Landscape');
        recOrientationBadge.textContent = t(`★推奨: ${oriLabel}`, `★Rec: ${oriLabel}`);
    }

    if (applyAutomatically) {
        if (printSizeSelect) printSizeSelect.value = recommendedPrintConfig.size;
        if (printOrientationSelect) printOrientationSelect.value = recommendedPrintConfig.orientation;
        if (printMarginSelect) printMarginSelect.value = recommendedPrintConfig.margin;
    }
    syncPrintRecommendationBadges();
}

function syncPrintRecommendationBadges() {
    const isRec = (
        (!printSizeSelect || printSizeSelect.value === recommendedPrintConfig.size) &&
        (!printOrientationSelect || printOrientationSelect.value === recommendedPrintConfig.orientation) &&
        (!printMarginSelect || printMarginSelect.value === recommendedPrintConfig.margin)
    );
    if (printRecStatusBadge) printRecStatusBadge.classList.toggle('hidden', !isRec);
    if (resetPrintRecBtn) resetPrintRecBtn.classList.toggle('hidden', isRec);
}

if (printSizeSelect) printSizeSelect.addEventListener('change', syncPrintRecommendationBadges);
if (printMarginSelect) printMarginSelect.addEventListener('change', syncPrintRecommendationBadges);
if (printOrientationSelect) {
    printOrientationSelect.addEventListener('change', () => {
        syncPrintRecommendationBadges();
        if (hasSessionBeenDrawnOrRestored) renderSelectedPool();
    });
}
if (resetPrintRecBtn) {
    resetPrintRecBtn.addEventListener('click', () => {
        if (printSizeSelect) printSizeSelect.value = recommendedPrintConfig.size;
        if (printOrientationSelect) printOrientationSelect.value = recommendedPrintConfig.orientation;
        if (printMarginSelect) printMarginSelect.value = recommendedPrintConfig.margin;
        syncPrintRecommendationBadges();
        if (hasSessionBeenDrawnOrRestored) renderSelectedPool();
    });
}
if (showPhaseNameCheckbox) {
    showPhaseNameCheckbox.addEventListener('change', () => {
        if (hasSessionBeenDrawnOrRestored) renderSelectedPool();
    });
}

// === シートヘッダー文字列生成 ＆ 描画 ===
function buildSheetHeaderTexts(poolName) {
    const pool = poolsData[poolName];
    if (!pool) return { title: '', subtitle: '' };

    const tName = tournamentNameInput ? tournamentNameInput.value.trim() : '';
    const showPhase = !showPhaseNameCheckbox || showPhaseNameCheckbox.checked;
    const pName = (showPhase && pool.phaseName) ? pool.phaseName : '';
    const isSingle = getEffectiveElimFormat() === 'single';
    const elimText = isSingle ? 'Single Elimination' : 'Double Elimination';
    const poolCountTotal = Object.keys(poolsData).length;

    const leftTitleParts = [];
    if (tName) leftTitleParts.push(tName);
    if (pName) leftTitleParts.push(pName);

    const poolPart = poolCountTotal > 1 ? `${poolName} - ` : '';
    const rightTitle = `${poolPart}${elimText} (${pool.count} players)`;
    const title = leftTitleParts.length > 0 ? `${leftTitleParts.join(' ')}　${rightTitle}` : rightTitle;

    const wNum = Number(winnersAdvanceCount?.value || 0);
    const lNum = isSingle ? 0 : Number(losersAdvanceCount?.value || 0);
    let subtitle = '';
    if (isSingle) {
        subtitle = wNum === 0 ? 'Run to Final' : `Qualifier: ${wNum}`;
    } else {
        subtitle = (wNum === 0 && lNum === 0)
            ? 'Run to Grand Final'
            : `Winners side qualifier: ${wNum} / Losers side qualifier: ${lNum}`;
    }
    return { title, subtitle };
}

function renderSelectedPool() {
    hideInlineMessage(generateErrorMsg);
    const poolName = getCurrentSelectedPoolName();
    if (!poolName || !poolsData[poolName]) {
        showInlineError(generateErrorMsg, t('描画できるプールデータがありません。', 'No pool data available to render.'));
        return;
    }

    const { title, subtitle } = buildSheetHeaderTexts(poolName);
    if (poolTitleEl) poolTitleEl.textContent = title;
    if (poolSubtitleEl) poolSubtitleEl.textContent = subtitle;

    if (previewPlaceholder) previewPlaceholder.classList.add('hidden');
    if (previewHeader) previewHeader.classList.remove('hidden');
    if (mainSheetBody) mainSheetBody.classList.remove('hidden');

    const metrics = buildBracketSheetContent(poolName, bracketContainer, checkinRosterContainer, previewArea);

    if (previewArea && metrics) {
        previewArea.style.width = `${metrics.canvasWidth}px`;
        previewArea.style.minHeight = `${metrics.canvasHeight}px`;
    }

    if (pendingLogoDataUrl) {
        renderLogoToContainer(logoDisplayContainer, pendingLogoDataUrl);
    }

    hasSessionBeenDrawnOrRestored = true;
    updateRestoreButtonAvailability();
    updateMatchOverridesSummaryUi();
    saveSessionToAutosave();

    requestAnimationFrame(() => {
        fitToViewport();
    });
}

if (generateBtn) {
    generateBtn.addEventListener('click', () => {
        renderSelectedPool();
    });
}

// === ズーム＆ドラッグ視点移動 ===
let currentZoomScale = 0.6;

function applyZoomScale(percent) {
    const clamped = Math.max(20, Math.min(150, Math.round(percent)));
    currentZoomScale = clamped / 100;
    if (zoomSlider) zoomSlider.value = String(clamped);
    if (zoomValue) zoomValue.textContent = `${clamped}%`;
    if (scaleWrapper && previewArea) {
        scaleWrapper.style.transform = `scale(${currentZoomScale})`;
        const w = previewArea.offsetWidth || 1400;
        const h = previewArea.offsetHeight || 990;
        scaleWrapper.style.width = `${Math.ceil(w * currentZoomScale)}px`;
        scaleWrapper.style.height = `${Math.ceil(h * currentZoomScale)}px`;
    }
}

function fitToViewport() {
    if (!viewport || !previewArea) return;
    const availW = Math.max(200, viewport.clientWidth - 48);
    const availH = Math.max(200, viewport.clientHeight - 48);
    const sheetW = previewArea.offsetWidth || 1400;
    const sheetH = previewArea.offsetHeight || 990;
    const fitScale = Math.min(availW / sheetW, availH / sheetH, 1.0);
    applyZoomScale(Math.max(20, Math.floor(fitScale * 100)));
}

if (zoomSlider) {
    zoomSlider.addEventListener('input', () => applyZoomScale(Number(zoomSlider.value)));
}
if (zoomFitBtn) {
    zoomFitBtn.addEventListener('click', fitToViewport);
}
if (zoomResetBtn) {
    zoomResetBtn.addEventListener('click', () => applyZoomScale(100));
}
window.addEventListener('resize', () => {
    if (hasSessionBeenDrawnOrRestored) fitToViewport();
});

if (viewport) {
    let isPanning = false;
    let panStartX = 0;
    let panStartY = 0;
    let panStartScrollLeft = 0;
    let panStartScrollTop = 0;

    viewport.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.match-box') || e.target.closest('.draggable-text-box') || e.target.closest('button, input, select')) {
            return;
        }
        isPanning = true;
        panStartX = e.clientX;
        panStartY = e.clientY;
        panStartScrollLeft = viewport.scrollLeft;
        panStartScrollTop = viewport.scrollTop;
        viewport.classList.add('is-panning');
    });

    window.addEventListener('mousemove', (e) => {
        if (!isPanning) return;
        viewport.scrollLeft = panStartScrollLeft - (e.clientX - panStartX);
        viewport.scrollTop = panStartScrollTop - (e.clientY - panStartY);
    });

    window.addEventListener('mouseup', () => {
        if (!isPanning) return;
        isPanning = false;
        viewport.classList.remove('is-panning');
    });
}

// === 右下ロゴアップロード（白黒PNGチェック＆縮小） ===
function renderLogoToContainer(containerEl, dataUrl) {
    if (!containerEl) return;
    if (!dataUrl) {
        containerEl.innerHTML = '';
        containerEl.classList.add('hidden');
        return;
    }
    containerEl.innerHTML = '';
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = 'Tournament Logo';
    img.style.maxHeight = `${MAX_LOGO_HEIGHT}px`;
    img.style.maxWidth = '260px';
    img.style.objectFit = 'contain';
    img.style.display = 'block';
    containerEl.style.right = '18px';
    containerEl.style.bottom = '16px';
    containerEl.appendChild(img);
    containerEl.classList.remove('hidden');
}

if (logoUpload) {
    logoUpload.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) {
            updateLogoFileNameDisplay('');
            return;
        }
        updateLogoFileNameDisplay(file.name);
        hideInlineMessage(logoStatus);

        if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) {
            showInlineError(logoStatus, t('PNG画像のみアップロードできます。', 'Only PNG images are supported.'));
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const checkCanvas = document.createElement('canvas');
                const scale = Math.min(1, 200 / Math.max(img.width, img.height, 1));
                checkCanvas.width = Math.max(1, Math.round(img.width * scale));
                checkCanvas.height = Math.max(1, Math.round(img.height * scale));
                const ctx = checkCanvas.getContext('2d');
                ctx.drawImage(img, 0, 0, checkCanvas.width, checkCanvas.height);
                const pixels = ctx.getImageData(0, 0, checkCanvas.width, checkCanvas.height).data;
                let coloredCount = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                    if (pixels[i + 3] < 20) continue;
                    const maxDiff = Math.max(
                        Math.abs(pixels[i] - pixels[i + 1]),
                        Math.abs(pixels[i + 1] - pixels[i + 2]),
                        Math.abs(pixels[i] - pixels[i + 2])
                    );
                    if (maxDiff > LOGO_COLOR_TOLERANCE) {
                        coloredCount++;
                        if (coloredCount > 15) break;
                    }
                }
                if (coloredCount > 15) {
                    showInlineError(
                        logoStatus,
                        t('白黒（モノクロ・グレースケール）のPNG画像のみ使用できます。', 'Please use a monochrome / grayscale PNG image only.')
                    );
                    return;
                }

                pendingLogoDataUrl = reader.result;
                renderLogoToContainer(logoDisplayContainer, pendingLogoDataUrl);
                if (clearLogoBtn) clearLogoBtn.classList.remove('hidden');
                showInlineSuccess(logoStatus, t('ロゴを配置しました。', 'Logo applied.'));
                if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

if (clearLogoBtn) {
    clearLogoBtn.addEventListener('click', () => {
        pendingLogoDataUrl = null;
        if (logoUpload) logoUpload.value = '';
        updateLogoFileNameDisplay('');
        renderLogoToContainer(logoDisplayContainer, null);
        clearLogoBtn.classList.add('hidden');
        hideInlineMessage(logoStatus);
        if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
    });
}

// === 高機能ドラッグテキストボックス（部分装飾対応） ===
function updateTextBoxStatus() {
    const count = customTextsLayer ? customTextsLayer.querySelectorAll('.draggable-text-box').length : 0;
    pendingTextBoxesCount = count;
    if (!textBoxStatus) return;
    if (count > 0) {
        showInlineInfo(textBoxStatus, t(`現在 ${count} 個のテキストボックスを配置中`, `${count} text box(es) active`));
    } else {
        hideInlineMessage(textBoxStatus);
    }
}

function serializeCustomTextBoxes() {
    if (!customTextsLayer) return [];
    return Array.from(customTextsLayer.querySelectorAll('.draggable-text-box')).map(box => {
        const content = box.querySelector('.draggable-text-content');
        return {
            text: content ? content.innerText : '',
            html: content ? content.innerHTML : '',
            x: parseInt(box.style.left, 10) || 40,
            y: parseInt(box.style.top, 10) || 40,
            fontSize: parseInt(content?.style.fontSize, 10) || 18,
            bold: content?.style.fontWeight === '700' || content?.style.fontWeight === 'bold',
            italic: content?.style.fontStyle === 'italic',
            underline: content?.style.textDecoration === 'underline',
            align: content?.style.textAlign || 'left',
            zIndex: parseInt(box.style.zIndex, 10) || 35,
            fromPreset: box.getAttribute('data-from-preset') === 'true'
        };
    });
}

function applySelectionInlineStyle(contentEl, styleProp, value, execCmdName) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && contentEl.contains(sel.anchorNode) && contentEl.contains(sel.focusNode)) {
        if (execCmdName) {
            document.execCommand(execCmdName, false, null);
        } else {
            const range = sel.getRangeAt(0);
            const span = document.createElement('span');
            span.style[styleProp] = value;
            try {
                range.surroundContents(span);
            } catch (_) {
                const frag = range.extractContents();
                span.appendChild(frag);
                range.insertNode(span);
            }
        }
        return true;
    }
    return false;
}

function createCustomTextBox(opts = {}) {
    if (!customTextsLayer) return null;
    const box = document.createElement('div');
    box.className = 'draggable-text-box pointer-events-auto';
    box.style.left = `${opts.x ?? 80}px`;
    box.style.top = `${opts.y ?? 120}px`;
    box.style.zIndex = String(opts.zIndex || (++topTextBoxZIndex));
    if (opts.fromPreset) box.setAttribute('data-from-preset', 'true');

    const controls = document.createElement('div');
    controls.className = 'text-box-controls';

    const leftTools = document.createElement('div');
    leftTools.className = 'flex items-center gap-1';

    const dragLabel = document.createElement('span');
    dragLabel.textContent = '⠿';
    dragLabel.className = 'font-bold pr-1';
    leftTools.appendChild(dragLabel);

    const content = document.createElement('div');
    content.className = 'draggable-text-content';
    content.contentEditable = 'true';
    content.style.fontSize = `${opts.fontSize || 18}px`;
    content.style.fontWeight = opts.bold ? '700' : '400';
    content.style.fontStyle = opts.italic ? 'italic' : 'normal';
    content.style.textDecoration = opts.underline ? 'underline' : 'none';
    content.style.textAlign = opts.align || 'left';
    if (opts.html) {
        content.innerHTML = opts.html;
    } else {
        content.textContent = opts.text || t('ここにテキストを入力...', 'Enter text here...');
    }

    const mkBtn = (label, titleText, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'text-tool-btn font-bold';
        b.textContent = label;
        b.title = titleText;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            onClick(b);
            if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
        });
        return b;
    };

    const boldBtn = mkBtn('B', 'Bold', (b) => {
        if (!applySelectionInlineStyle(content, 'fontWeight', '700', 'bold')) {
            const isB = content.style.fontWeight === '700' || content.style.fontWeight === 'bold';
            content.style.fontWeight = isB ? '400' : '700';
            b.classList.toggle('active', !isB);
        }
    });
    if (opts.bold) boldBtn.classList.add('active');

    const italicBtn = mkBtn('I', 'Italic', (b) => {
        if (!applySelectionInlineStyle(content, 'fontStyle', 'italic', 'italic')) {
            const isI = content.style.fontStyle === 'italic';
            content.style.fontStyle = isI ? 'normal' : 'italic';
            b.classList.toggle('active', !isI);
        }
    });
    if (opts.italic) italicBtn.classList.add('active');

    const underBtn = mkBtn('U', 'Underline', (b) => {
        if (!applySelectionInlineStyle(content, 'textDecoration', 'underline', 'underline')) {
            const isU = content.style.textDecoration === 'underline';
            content.style.textDecoration = isU ? 'none' : 'underline';
            b.classList.toggle('active', !isU);
        }
    });
    if (opts.underline) underBtn.classList.add('active');

    const sizeInput = document.createElement('input');
    sizeInput.type = 'number';
    sizeInput.min = '8';
    sizeInput.max = '96';
    sizeInput.value = String(opts.fontSize || 18);
    sizeInput.className = 'text-size-input';
    sizeInput.title = 'Font Size (px)';
    sizeInput.addEventListener('input', () => {
        const px = Math.max(8, Math.min(96, parseInt(sizeInput.value, 10) || 18));
        if (!applySelectionInlineStyle(content, 'fontSize', `${px}px`, null)) {
            content.style.fontSize = `${px}px`;
        }
        if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
    });

    const alignL = mkBtn('左', 'Align Left', () => { content.style.textAlign = 'left'; });
    const alignC = mkBtn('中', 'Align Center', () => { content.style.textAlign = 'center'; });
    const alignR = mkBtn('右', 'Align Right', () => { content.style.textAlign = 'right'; });
    if (IS_EN) {
        alignL.textContent = 'L';
        alignC.textContent = 'C';
        alignR.textContent = 'R';
    }

    leftTools.append(boldBtn, italicBtn, underBtn, sizeInput, alignL, alignC, alignR);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '×';
    delBtn.className = 'text-red-600 hover:text-red-800 font-black px-1 text-sm leading-none';
    delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        box.remove();
        updateTextBoxStatus();
        if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
    });

    controls.append(leftTools, delBtn);
    box.append(controls, content);

    box.addEventListener('mousedown', () => {
        box.style.zIndex = String(++topTextBoxZIndex);
    });

    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let origLeft = 0;
    let origTop = 0;

    controls.addEventListener('mousedown', (e) => {
        if (e.target.closest('button, input')) return;
        isDragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        origLeft = parseInt(box.style.left, 10) || 0;
        origTop = parseInt(box.style.top, 10) || 0;
        e.preventDefault();
        e.stopPropagation();
    });

    window.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const scale = currentZoomScale || 1;
        const dx = (e.clientX - dragStartX) / scale;
        const dy = (e.clientY - dragStartY) / scale;
        box.style.left = `${Math.max(0, Math.round(origLeft + dx))}px`;
        box.style.top = `${Math.max(0, Math.round(origTop + dy))}px`;
    });

    window.addEventListener('mouseup', () => {
        if (!isDragging) return;
        isDragging = false;
        if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
    });

    content.addEventListener('input', () => {
        if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
    });

    customTextsLayer.appendChild(box);
    updateTextBoxStatus();
    return box;
}

if (addTextBtn) {
    addTextBtn.addEventListener('click', () => {
        createCustomTextBox({
            x: 120 + (pendingTextBoxesCount * 24),
            y: 120 + (pendingTextBoxesCount * 24),
            fontSize: 20,
            bold: true
        });
        if (hasSessionBeenDrawnOrRestored) saveSessionToAutosave();
    });
}

// === 対戦カード個別編集モーダル（DQ・配信台） ===
function openMatchEditModal(poolName, matchLabel, p1Name, p2Name, defaultStream, defaultDq) {
    currentEditingMatchKey = `${poolName}_${matchLabel}`;
    const ov = matchOverrides[currentEditingMatchKey] || {};

    if (modalMatchTitle) {
        modalMatchTitle.textContent = IS_EN
            ? `${poolName} - Match ${matchLabel} Settings`
            : `${poolName} - Match ${matchLabel} の設定`;
    }
    if (modalP1Label) modalP1Label.textContent = `${t('上段', 'Top')}: ${p1Name || t('(未確定)', '(TBD)')}`;
    if (modalP2Label) modalP2Label.textContent = `${t('下段', 'Bottom')}: ${p2Name || t('(未確定)', '(TBD)')}`;

    if (modalP1Dq) modalP1Dq.checked = ov.dqP1 !== undefined ? Boolean(ov.dqP1) : Boolean(defaultDq?.dqP1);
    if (modalP2Dq) modalP2Dq.checked = ov.dqP2 !== undefined ? Boolean(ov.dqP2) : Boolean(defaultDq?.dqP2);

    const streamOn = ov.streamEnabled !== undefined ? Boolean(ov.streamEnabled) : Boolean(defaultStream?.enabled);
    const streamName = ov.streamChannel !== undefined ? ov.streamChannel : (defaultStream?.channel || '');
    if (modalStreamEnable) modalStreamEnable.checked = streamOn;
    if (modalStreamChannel) modalStreamChannel.value = streamName;

    if (modalStreamSuggestions) {
        modalStreamSuggestions.innerHTML = '';
        const suggestions = new Set(tournamentStreamsList || []);
        Object.values(matchOverrides).forEach(v => {
            if (v && v.streamChannel) suggestions.add(v.streamChannel);
        });
        suggestions.forEach(sName => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'px-2 py-0.5 rounded bg-pink-50 hover:bg-pink-100 text-[#DB2777] border border-pink-200 text-[10px] font-bold';
            chip.textContent = sName;
            chip.addEventListener('click', () => {
                if (modalStreamEnable) modalStreamEnable.checked = true;
                if (modalStreamChannel) modalStreamChannel.value = sName;
            });
            modalStreamSuggestions.appendChild(chip);
        });
    }

    if (matchEditModal) matchEditModal.classList.remove('hidden');
}

function closeMatchEditModal() {
    if (matchEditModal) matchEditModal.classList.add('hidden');
    currentEditingMatchKey = null;
}

if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeMatchEditModal);
if (modalCancelBtn) modalCancelBtn.addEventListener('click', closeMatchEditModal);
if (matchEditModal) {
    matchEditModal.addEventListener('click', (e) => {
        if (e.target === matchEditModal) closeMatchEditModal();
    });
}
if (modalSaveBtn) {
    modalSaveBtn.addEventListener('click', () => {
        if (!currentEditingMatchKey) return;
        matchOverrides[currentEditingMatchKey] = {
            dqP1: Boolean(modalP1Dq?.checked),
            dqP2: Boolean(modalP2Dq?.checked),
            streamEnabled: Boolean(modalStreamEnable?.checked),
            streamChannel: (modalStreamChannel?.value || '').trim()
        };
        closeMatchEditModal();
        renderSelectedPool();
    });
}

function updateMatchOverridesSummaryUi() {
    if (!matchOverridesSummaryList || !matchOverridesCountBadge) return;
    const items = [];

    Object.keys(poolsData).forEach(poolName => {
        const pool = poolsData[poolName];
        const allLabels = new Set();
        Object.keys(pool.apiDqByMatchLabel || {}).forEach(lbl => allLabels.add(lbl));
        Object.keys(pool.apiStreamByRoundIndex || {}).forEach(k => {
            if (k.startsWith('id_')) allLabels.add(k.slice(3));
        });
        Object.keys(matchOverrides).forEach(k => {
            if (k.startsWith(`${poolName}_`)) allLabels.add(k.slice(poolName.length + 1));
        });

        allLabels.forEach(lbl => {
            const ov = matchOverrides[`${poolName}_${lbl}`] || {};
            const apiDq = pool.apiDqByMatchLabel?.[lbl] || {};
            const apiSt = pool.apiStreamByRoundIndex?.[`id_${lbl}`] || {};

            const hasDq = (ov.dqP1 !== undefined ? ov.dqP1 : apiDq.dqP1) || (ov.dqP2 !== undefined ? ov.dqP2 : apiDq.dqP2);
            const hasStream = ov.streamEnabled !== undefined ? ov.streamEnabled : apiSt.enabled;
            const ch = ov.streamChannel !== undefined ? ov.streamChannel : (apiSt.channel || '');

            if (hasDq || hasStream) {
                items.push({ poolName, matchLabel: lbl, hasDq, hasStream, channel: ch });
            }
        });
    });

    matchOverridesCountBadge.textContent = IS_EN ? `${items.length}` : `${items.length}件`;
    matchOverridesSummaryList.innerHTML = '';

    if (items.length === 0) {
        const p = document.createElement('p');
        p.className = 'text-[10px] text-gray-400';
        p.textContent = t('現在設定されているDQ・配信台はありません', 'No DQ or Stream matches configured');
        matchOverridesSummaryList.appendChild(p);
        return;
    }

    items.forEach(item => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'w-full text-left px-2 py-1 rounded bg-white hover:bg-pink-50 border border-gray-200 text-[10.5px] flex items-center justify-between gap-1 transition';
        const tags = [];
        if (item.hasDq) tags.push('🚫DQ');
        if (item.hasStream) tags.push(`📺${item.channel || 'Stream'}`);
        btn.innerHTML = `<span class="font-bold text-gray-800 truncate">${item.poolName} / ${item.matchLabel}</span><span class="text-[#DB2777] font-bold shrink-0">${tags.join(' ')}</span>`;
        btn.addEventListener('click', () => {
            if (poolSelect && poolsData[item.poolName]) {
                poolSelect.value = item.poolName;
                renderSelectedPool();
            }
        });
        matchOverridesSummaryList.appendChild(btn);
    });
}

if (clearDqOverridesBtn) {
    clearDqOverridesBtn.addEventListener('click', () => {
        Object.keys(matchOverrides).forEach(k => {
            matchOverrides[k].dqP1 = false;
            matchOverrides[k].dqP2 = false;
        });
        Object.values(poolsData).forEach(p => { p.apiDqByMatchLabel = {}; });
        if (hasSessionBeenDrawnOrRestored) renderSelectedPool();
        else updateMatchOverridesSummaryUi();
    });
}

if (clearStreamOverridesBtn) {
    clearStreamOverridesBtn.addEventListener('click', () => {
        Object.keys(matchOverrides).forEach(k => {
            matchOverrides[k].streamEnabled = false;
            matchOverrides[k].streamChannel = '';
        });
        Object.values(poolsData).forEach(p => { p.apiStreamByRoundIndex = {}; });
        if (hasSessionBeenDrawnOrRestored) renderSelectedPool();
        else updateMatchOverridesSummaryUi();
    });
}

// === 作業状態の自動保存＆ワンクリック復元 ===
function saveSessionToAutosave() {
    try {
        const state = {
            savedAt: Date.now(),
            preset: presetSelect ? presetSelect.value : '',
            kurobraGame: kurobraGameSelect ? kurobraGameSelect.value : 'sp',
            testFormat: testPresetFormatSelect ? testPresetFormatSelect.value : 'double',
            presetNumber: presetNumberInput ? presetNumberInput.value : '',
            tournamentName: tournamentNameInput ? tournamentNameInput.value : '',
            elimFormat: elimFormatSelect ? elimFormatSelect.value : '',
            winnersAdvance: winnersAdvanceCount ? winnersAdvanceCount.value : '',
            losersAdvance: losersAdvanceCount ? losersAdvanceCount.value : '',
            baseBoSelect: baseBoSelect ? baseBoSelect.value : '',
            baseBoValue,
            isCustomBoConfirmed,
            changeMode: document.querySelector('input[name="change-mode"]:checked')?.value || 'no',
            wRound: winnersRoundSelect ? winnersRoundSelect.value : 'none',
            wBo: winnersBoSelect ? winnersBoSelect.value : '5',
            wCustom: winnersCustomInput ? winnersCustomInput.value : '',
            lRound: losersRoundSelect ? losersRoundSelect.value : 'none',
            lBo: losersBoSelect ? losersBoSelect.value : '5',
            lCustom: losersCustomInput ? losersCustomInput.value : '',
            targetPhase: targetPhaseInput ? targetPhaseInput.value : '',
            selectedPool: getCurrentSelectedPoolName(),
            printSize: printSizeSelect ? printSizeSelect.value : 'A3',
            printOrientation: printOrientationSelect ? printOrientationSelect.value : 'landscape',
            printMargin: printMarginSelect ? printMarginSelect.value : 'standard',
            showPhaseName: showPhaseNameCheckbox ? showPhaseNameCheckbox.checked : true,
            poolsData,
            matchOverrides,
            pendingLogoDataUrl,
            textBoxes: serializeCustomTextBoxes()
        };
        localStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
}

function updateRestoreButtonAvailability() {
    if (!restoreSessionBtn) return;
    let hasSaved = false;
    try {
        hasSaved = Boolean(localStorage.getItem(AUTOSAVE_STORAGE_KEY));
    } catch (_) {}

    const enable = hasSaved && !hasSessionBeenDrawnOrRestored;
    restoreSessionBtn.disabled = !enable;
    if (enable) {
        restoreSessionBtn.className = 'w-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 px-3 py-1.5 rounded transition font-bold text-xs cursor-pointer shadow-sm';
    } else {
        restoreSessionBtn.className = 'w-full bg-gray-200 text-gray-400 border border-gray-300 px-3 py-1.5 rounded transition font-bold text-xs cursor-not-allowed';
    }
}

if (restoreSessionBtn) {
    restoreSessionBtn.addEventListener('click', () => {
        try {
            const raw = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
            if (!raw) return;
            const st = JSON.parse(raw);
            if (!st || !st.poolsData || Object.keys(st.poolsData).length === 0) return;

            if (presetSelect) presetSelect.value = st.preset || '';
            setTestPresetLockState(st.preset === 'テスト用');
            if (kurobraGameWrapper) kurobraGameWrapper.classList.toggle('hidden', st.preset !== 'クロブラ');
            if (testPresetFormatWrapper) testPresetFormatWrapper.classList.toggle('hidden', st.preset !== 'テスト用');
            if (presetNumberWrapper) presetNumberWrapper.classList.toggle('hidden', !['Vic-Seekers', 'クロブラ', 'IMPACT MAJOR'].includes(st.preset));

            if (kurobraGameSelect && st.kurobraGame) kurobraGameSelect.value = st.kurobraGame;
            if (testPresetFormatSelect && st.testFormat) testPresetFormatSelect.value = st.testFormat;
            if (presetNumberInput) presetNumberInput.value = st.presetNumber || '';
            if (tournamentNameInput) tournamentNameInput.value = st.tournamentName || '';
            if (elimFormatSelect) elimFormatSelect.value = st.elimFormat || 'double';
            updateElimFormatUiVisibility();

            applyParsedPoolsToUi(st.poolsData, null, 'csv', st.selectedPool || '');

            if (winnersAdvanceCount) winnersAdvanceCount.value = st.winnersAdvance ?? '0';
            if (losersAdvanceCount) losersAdvanceCount.value = st.losersAdvance ?? '0';
            if (targetPhaseInput) targetPhaseInput.value = st.targetPhase || '';
            updateTargetPhaseAvailability();

            if (baseBoSelect) baseBoSelect.value = st.baseBoSelect || '5';
            baseBoValue = st.baseBoValue || st.baseBoSelect || '5';
            isCustomBoConfirmed = Boolean(st.isCustomBoConfirmed);

            changeModeRadios.forEach(r => { r.checked = (r.value === (st.changeMode || 'no')); });
            if (roundChangeContainer) roundChangeContainer.classList.toggle('hidden', st.changeMode !== 'yes');
            refreshRoundChangeSelectors();

            if (winnersRoundSelect && st.wRound) setSelectValueOrAddOption(winnersRoundSelect, st.wRound);
            if (winnersBoSelect && st.wBo) winnersBoSelect.value = st.wBo;
            if (winnersCustomInput) winnersCustomInput.value = st.wCustom || '';
            if (losersRoundSelect && st.lRound) setSelectValueOrAddOption(losersRoundSelect, st.lRound);
            if (losersBoSelect && st.lBo) losersBoSelect.value = st.lBo;
            if (losersCustomInput) losersCustomInput.value = st.lCustom || '';

            if (printSizeSelect && st.printSize) printSizeSelect.value = st.printSize;
            if (printOrientationSelect && st.printOrientation) printOrientationSelect.value = st.printOrientation;
            if (printMarginSelect && st.printMargin) printMarginSelect.value = st.printMargin;
            if (showPhaseNameCheckbox) showPhaseNameCheckbox.checked = st.showPhaseName !== false;
            syncPrintRecommendationBadges();

            matchOverrides = st.matchOverrides || {};
            pendingLogoDataUrl = st.pendingLogoDataUrl || null;
            renderLogoToContainer(logoDisplayContainer, pendingLogoDataUrl);
            if (clearLogoBtn) clearLogoBtn.classList.toggle('hidden', !pendingLogoDataUrl);

            if (customTextsLayer) customTextsLayer.innerHTML = '';
            (st.textBoxes || []).forEach(tb => createCustomTextBox(tb));

            updateGenerateButtonState();
            renderSelectedPool();
            showInlineSuccess(restoreSessionStatus, t('直前の作業状態を復元しました。', 'Previous session restored.'));
        } catch (err) {
            showInlineError(restoreSessionStatus, t('復元に失敗しました。', 'Failed to restore session.'));
        }
    });
}

// === 出力ファイル名生成（印刷設定項目付き） ===
function buildExportPdfFilename(isAllPools, singlePoolName = '') {
    const preset = presetSelect ? presetSelect.value : '';
    const numVal = (presetNumberInput ? presetNumberInput.value : '').replace(/[^0-9]/g, '');
    const tName = (tournamentNameInput ? tournamentNameInput.value : '').trim();

    let nameSlug = '';
    if (preset === 'クロブラ') {
        const game = kurobraGameSelect ? kurobraGameSelect.value : 'sp';
        nameSlug = `kurobra${numVal}${game}`;
    } else if (preset === 'Vic-Seekers') {
        nameSlug = `vic-seekers${numVal}`;
    } else if (preset === 'IMPACT MAJOR') {
        nameSlug = `impact-major${numVal}`;
    } else if (preset === 'テスト用') {
        nameSlug = `test_${getEffectiveElimFormat()}`;
    } else if (tName) {
        nameSlug = tName
            .toLowerCase()
            .replace(/#/g, '')
            .replace(/\s+/g, '-')
            .replace(/[\\/:*?"<>|]/g, '')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');
    } else {
        nameSlug = 'bracket';
    }

    const poolNames = Object.keys(poolsData);
    const poolSuffix = (!isAllPools && poolNames.length > 1 && singlePoolName)
        ? `_${singlePoolName.toLowerCase().replace(/\s+/g, '')}`
        : '';

    const sizeLower = (printSizeSelect ? printSizeSelect.value : 'A3').toLowerCase();
    const orientVal = printOrientationSelect ? printOrientationSelect.value : 'landscape';
    const orientStr = IS_JA
        ? (orientVal === 'portrait' ? 'portrait(縦)' : 'landscape(横)')
        : orientVal;

    return `bp_${nameSlug}${poolSuffix}_${sizeLower}_${orientStr}.pdf`;
}

// === シートキャプチャ ＆ JPG / PDF直接ダウンロード ===
async function captureSheetElementAsJpeg(sheetEl, quality = 0.90) {
    sheetEl.classList.add('exporting');
    try {
        try {
            if (window.htmlToImage && typeof window.htmlToImage.toJpeg === 'function') {
                return await window.htmlToImage.toJpeg(sheetEl, {
                    quality,
                    backgroundColor: '#ffffff',
                    pixelRatio: 1.5,
                    cacheBust: true
                });
            }
        } catch (_) {}

        const canvas = await window.html2canvas(sheetEl, {
            backgroundColor: '#ffffff',
            scale: 1.5,
            useCORS: true,
            logging: false
        });
        return canvas.toDataURL('image/jpeg', quality);
    } finally {
        sheetEl.classList.remove('exporting');
    }
}

async function capturePoolOffscreenAsJpeg(poolName) {
    if (!batchPrintContainer) return null;
    batchPrintContainer.innerHTML = '';
    batchPrintContainer.classList.remove('hidden');
    batchPrintContainer.style.position = 'fixed';
    batchPrintContainer.style.left = '-99999px';
    batchPrintContainer.style.top = '0px';
    batchPrintContainer.style.zIndex = '-1';

    const sheet = document.createElement('div');
    sheet.className = 'batch-print-sheet';
    sheet.style.padding = '12px 14px';

    const { title, subtitle } = buildSheetHeaderTexts(poolName);
    const header = document.createElement('div');
    header.className = 'border-b-2 border-gray-800 pb-1.5 mb-2.5 flex justify-between items-end shrink-0';
    header.innerHTML = `
        <div>
            <h2 class="text-2xl font-bold text-gray-900"></h2>
            <p class="text-sm text-gray-600 font-medium"></p>
        </div>
        <div class="text-right text-xs text-gray-600 leading-snug font-medium">
            <p>https://tesnoo.github.io/BracketPrinter/</p>
            <p>Contact: @Tesnoo_ssb</p>
        </div>
    `;
    header.querySelector('h2').textContent = title;
    header.querySelector('p').textContent = subtitle;

    const body = document.createElement('div');
    body.className = 'flex-1 flex flex-col relative w-full';
    const bCont = document.createElement('div');
    bCont.className = 'flex flex-col justify-between w-full';
    const rCont = document.createElement('div');
    rCont.className = 'absolute top-0 right-0 z-10';
    body.append(bCont, rCont);

    const lCont = document.createElement('div');
    lCont.className = 'hidden absolute z-20 pointer-events-none';

    const tLayer = document.createElement('div');
    tLayer.className = 'absolute inset-0 z-30 pointer-events-none';
    serializeCustomTextBoxes().forEach(tb => {
        const box = document.createElement('div');
        box.style.position = 'absolute';
        box.style.left = `${tb.x}px`;
        box.style.top = `${tb.y}px`;
        box.style.zIndex = String(tb.zIndex || 35);
        const content = document.createElement('div');
        content.className = 'draggable-text-content';
        content.style.fontSize = `${tb.fontSize}px`;
        content.style.fontWeight = tb.bold ? '700' : '400';
        content.style.fontStyle = tb.italic ? 'italic' : 'normal';
        content.style.textDecoration = tb.underline ? 'underline' : 'none';
        content.style.textAlign = tb.align || 'left';
        content.innerHTML = tb.html || tb.text;
        box.appendChild(content);
        tLayer.appendChild(box);
    });

    sheet.append(header, body, lCont, tLayer);
    batchPrintContainer.appendChild(sheet);

    const metrics = buildBracketSheetContent(poolName, bCont, rCont, sheet);
    sheet.style.width = `${metrics.canvasWidth}px`;
    sheet.style.minHeight = `${metrics.canvasHeight}px`;
    if (pendingLogoDataUrl) renderLogoToContainer(lCont, pendingLogoDataUrl);

    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const dataUrl = await captureSheetElementAsJpeg(sheet, 0.88);
    sheet.classList.remove('exporting');
    batchPrintContainer.innerHTML = '';
    batchPrintContainer.classList.add('hidden');
    return { dataUrl, width: metrics.canvasWidth, height: metrics.canvasHeight };
}

function getPaperDimensionsMm(sizeKey, orientation) {
    const baseMm = {
        A3: [297, 420],
        B4: [257, 364],
        A4: [210, 297],
        B5: [182, 257],
        A5: [148, 210]
    };
    const [shortSide, longSide] = baseMm[sizeKey] || baseMm.A3;
    return orientation === 'portrait'
        ? { w: shortSide, h: longSide }
        : { w: longSide, h: shortSide };
}

function getMarginMm(marginKey) {
    if (marginKey === 'narrow') return 4;
    if (marginKey === 'wide') return 14;
    return 8;
}

async function downloadPoolsAsPdfDirect(poolNamesList, isAllPools) {
    hideInlineMessage(exportErrorMsg);
    if (!hasSessionBeenDrawnOrRestored || poolNamesList.length === 0) {
        showInlineError(exportErrorMsg, t('先に「ブラケットを描画する」を押してください。', 'Please render a bracket first.'));
        return;
    }
    if (!window.jspdf || !window.jspdf.jsPDF) {
        showInlineError(exportErrorMsg, t('PDFライブラリの読み込みに失敗しました。', 'Failed to load PDF library.'));
        return;
    }

    const sizeKey = printSizeSelect ? printSizeSelect.value : 'A3';
    const orientVal = printOrientationSelect ? printOrientationSelect.value : 'landscape';
    const marginKey = printMarginSelect ? printMarginSelect.value : 'standard';
    const paper = getPaperDimensionsMm(sizeKey, orientVal);
    const margin = getMarginMm(marginKey);

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({
        orientation: orientVal === 'portrait' ? 'p' : 'l',
        unit: 'mm',
        format: [paper.w, paper.h],
        compress: true
    });

    const usableW = paper.w - margin * 2;
    const usableH = paper.h - margin * 2;

    try {
        for (let i = 0; i < poolNamesList.length; i++) {
            const pName = poolNamesList[i];
            showInlineInfo(
                exportErrorMsg,
                t(
                    `⏳ PDFを生成中... (${i + 1} / ${poolNamesList.length}: ${pName})`,
                    `⏳ Generating PDF... (${i + 1} / ${poolNamesList.length}: ${pName})`
                )
            );
            const captured = await capturePoolOffscreenAsJpeg(pName);
            if (!captured || !captured.dataUrl) continue;

            if (i > 0) {
                pdf.addPage([paper.w, paper.h], orientVal === 'portrait' ? 'p' : 'l');
            }
            const imgRatio = captured.width / captured.height;
            let drawW_mm = usableW;
            let drawH_mm = drawW_mm / imgRatio;
            if (drawH_mm > usableH) {
                drawH_mm = usableH;
                drawW_mm = drawH_mm * imgRatio;
            }
            const offsetX = margin + (usableW - drawW_mm) / 2;
            const offsetY = margin + (usableH - drawH_mm) / 2;
            pdf.addImage(captured.dataUrl, 'JPEG', offsetX, offsetY, drawW_mm, drawH_mm, undefined, 'FAST');
        }

        const filename = buildExportPdfFilename(isAllPools, poolNamesList[0]);
        pdf.save(filename);
        showInlineSuccess(
            exportErrorMsg,
            t(`PDF「${filename}」を出力しました。`, `Exported PDF "${filename}".`)
        );
    } catch (err) {
        showInlineError(exportErrorMsg, `${t('PDF生成中にエラーが発生しました: ', 'PDF generation error: ')}${err.message || err}`);
    }
}

if (exportBtn) {
    exportBtn.addEventListener('click', async () => {
        hideInlineMessage(exportErrorMsg);
        if (!hasSessionBeenDrawnOrRestored) {
            showInlineError(exportErrorMsg, t('先に「ブラケットを描画する」を押してください。', 'Please render a bracket first.'));
            return;
        }
        const poolName = getCurrentSelectedPoolName();
        showInlineInfo(exportErrorMsg, t('⏳ 画像を生成しています...', '⏳ Generating image...'));
        try {
            const captured = await capturePoolOffscreenAsJpeg(poolName);
            if (!captured || !captured.dataUrl) throw new Error('Capture failed');
            const a = document.createElement('a');
            a.href = captured.dataUrl;
            a.download = `${poolName.replace(/\s+/g, '_')}.jpg`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            showInlineSuccess(exportErrorMsg, t(`画像「${a.download}」を保存しました。`, `Saved image "${a.download}".`));
        } catch (err) {
            showInlineError(exportErrorMsg, `${t('画像保存に失敗しました: ', 'Image export failed: ')}${err.message || err}`);
        }
    });
}

if (exportPdfBtn) {
    exportPdfBtn.addEventListener('click', () => {
        const poolName = getCurrentSelectedPoolName();
        downloadPoolsAsPdfDirect(poolName ? [poolName] : [], false);
    });
}

if (exportAllPdfBtn) {
    exportAllPdfBtn.addEventListener('click', () => {
        const allNames = sortPoolNamesNaturally(Object.keys(poolsData));
        downloadPoolsAsPdfDirect(allNames, true);
    });
}

// === 所有者専用メンテナンス管理モーダル（GitHub API連携） ===
(function initMaintenanceAdmin() {
    const brandHeader = document.getElementById('app-brand-header');
    const secretTrigger = document.getElementById('maintenance-secret-trigger');
    const devBanner = document.getElementById('dev-maintenance-banner');
    const devBannerOpenBtn = document.getElementById('dev-banner-open-admin-btn');

    const adminModal = document.getElementById('maintenance-admin-modal');
    const adminCloseBtn = document.getElementById('maint-admin-close-btn');
    const adminCancelBtn = document.getElementById('maint-admin-cancel-btn');
    const adminSaveBtn = document.getElementById('maint-admin-save-btn');
    const ghTokenInput = document.getElementById('maint-github-token');
    const ghRepoInput = document.getElementById('maint-github-repo');
    const enableCb = document.getElementById('maint-enable-checkbox');
    const titleInput = document.getElementById('maint-title-input');
    const msgInput = document.getElementById('maint-message-input');
    const etaInput = document.getElementById('maint-eta-input');
    const adminStatus = document.getElementById('maint-admin-status');

    let tapCount = 0;
    let tapTimer = null;

    async function loadCurrentMaintenanceJson() {
        const candidates = resolveAssetCandidates('maintenance.json');
        for (const u of candidates) {
            try {
                const res = await fetch(`${u}?t=${Date.now()}`, { cache: 'no-store' });
                if (res.ok) return await res.json();
            } catch (_) {}
        }
        return null;
    }

    async function openAdminModal() {
        hideInlineMessage(adminStatus);
        try {
            const savedGh = localStorage.getItem('bracket_printer_gh_token') || '';
            if (ghTokenInput && savedGh) ghTokenInput.value = savedGh;
        } catch (_) {}

        const cfg = await loadCurrentMaintenanceJson();
        if (cfg) {
            if (enableCb) enableCb.checked = Boolean(cfg.enabled);
            if (titleInput) titleInput.value = cfg.title || '';
            if (msgInput) msgInput.value = cfg.message || '';
            if (etaInput) etaInput.value = cfg.eta || '';
        }
        if (adminModal) adminModal.classList.remove('hidden');
    }

    function registerSecretTap() {
        tapCount++;
        if (tapTimer) clearTimeout(tapTimer);
        tapTimer = setTimeout(() => { tapCount = 0; }, 1500);
        if (tapCount >= 5) {
            tapCount = 0;
            openAdminModal();
        }
    }

    if (brandHeader) brandHeader.addEventListener('click', registerSecretTap);
    if (secretTrigger) secretTrigger.addEventListener('click', registerSecretTap);
    if (devBannerOpenBtn) devBannerOpenBtn.addEventListener('click', openAdminModal);
    if (adminCloseBtn) adminCloseBtn.addEventListener('click', () => adminModal?.classList.add('hidden'));
    if (adminCancelBtn) adminCancelBtn.addEventListener('click', () => adminModal?.classList.add('hidden'));

    if (adminSaveBtn) {
        adminSaveBtn.addEventListener('click', async () => {
            const ghToken = ghTokenInput ? ghTokenInput.value.trim() : '';
            const repo = ghRepoInput ? ghRepoInput.value.trim() : 'Tesnoo/BracketPrinter';
            if (!ghToken) {
                showInlineError(adminStatus, 'GitHub Tokenを入力してください。');
                return;
            }
            try { localStorage.setItem('bracket_printer_gh_token', ghToken); } catch (_) {}

            showInlineInfo(adminStatus, '⏳ GitHubへ反映中...');
            try {
                const apiUrl = `https://api.github.com/repos/${repo}/contents/maintenance.json`;
                const getRes = await fetch(apiUrl, {
                    headers: { Authorization: `Bearer ${ghToken}`, Accept: 'application/vnd.github+json' }
                });
                const existing = getRes.ok ? await getRes.json() : null;

                const newContentObj = {
                    enabled: Boolean(enableCb?.checked),
                    title: (titleInput?.value || '').trim() || 'ただいまメンテナンス中です',
                    message: (msgInput?.value || '').trim(),
                    eta: (etaInput?.value || '').trim(),
                    updatedAt: new Date().toISOString()
                };
                const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(newContentObj, null, 2))));

                const putRes = await fetch(apiUrl, {
                    method: 'PUT',
                    headers: {
                        Authorization: `Bearer ${ghToken}`,
                        Accept: 'application/vnd.github+json',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        message: `Update maintenance.json (enabled=${newContentObj.enabled})`,
                        content: encoded,
                        sha: existing?.sha
                    })
                });
                if (!putRes.ok) throw new Error(`HTTP ${putRes.status}`);
                showInlineSuccess(adminStatus, 'GitHubへ即時反映しました！');
            } catch (err) {
                showInlineError(adminStatus, `反映に失敗しました: ${err.message || err}`);
            }
        });
    }

    const p = window.location.pathname.toLowerCase();
    const h = window.location.hostname.toLowerCase();
    const isDev = p.includes('/dev/') || p.endsWith('/dev') || h === 'localhost' || h === '127.0.0.1';
    if (isDev && devBanner) {
        loadCurrentMaintenanceJson().then(cfg => {
            if (cfg && cfg.enabled) devBanner.classList.remove('hidden');
        });
    }
})();

// === 初期化処理 ===
updateElimFormatUiVisibility();
updateRestoreButtonAvailability();
updateGenerateButtonState();
syncPrintRecommendationBadges();
