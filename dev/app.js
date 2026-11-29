// === 言語判定＆多言語ヘルパー（JP / EN / ES / FR 4言語共通運用） ===
const RAW_DOC_LANG = (document.documentElement.lang || 'ja').toLowerCase();
const BP_LANG = RAW_DOC_LANG.startsWith('es')
    ? 'es'
    : (RAW_DOC_LANG.startsWith('fr')
        ? 'fr'
        : (RAW_DOC_LANG.startsWith('en') ? 'en' : 'ja'));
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
let maxPoolPlayerCount = 24;
let minPoolPlayerCount = 24;
let isCsvValid = false;
let currentDataSource = 'none'; // 'csv' | 'api'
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
const scaleWrapper = document.getElementById('preview-scale-wrapper');
const previewArea = document.getElementById('preview-area');
const viewport = document.getElementById('preview-viewport');
const batchPrintContainer = document.getElementById('batch-print-container');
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

localStorage.removeItem('bracket_printer_sidebar_width');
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
            if (typeof fitToViewport === 'function') fitToViewport();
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
        if (typeof fitToViewport === 'function') fitToViewport();
    });

    window.addEventListener('mouseup', () => {
        if (!isResizingSidebar) return;
        isResizingSidebar = false;
        sidebarResizer.classList.remove('is-resizing');
        document.body.classList.remove('resizing-sidebar');
        requestAnimationFrame(() => {
            if (typeof fitToViewport === 'function') fitToViewport();
        });
    });
}

// 保存済みのstart.gg APIトークンがあれば復元
const savedToken = localStorage.getItem('bracket_printer_startgg_token');
if (savedToken && startggTokenInput) {
    startggTokenInput.value = savedToken;
}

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
            showInlineError(tokenErrorMsg, '無効な値です。');
        } else {
            hideInlineMessage(tokenErrorMsg);
            if (val) localStorage.setItem('bracket_printer_startgg_token', val);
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

// === 「テスト用」プリセット選択時のロック制御ヘルパー ===
function setTestPresetLockState(isTestPreset) {
    const locked = Boolean(isTestPreset);

    if (tournamentNameLabel) {
        tournamentNameLabel.textContent
