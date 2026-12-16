// Safari ブックマークのURL置換（JXA / macOS）
// Safariで通常フォルダを1つコピーしてから実行:
// osascript -l JavaScript safari-bookmark-url-replace.js old.example.com new.example.com
// Safari本体・iCloud・Bookmarks.plistを直接変更しない。
// クリップボードに別名のフォルダを生成する。貼り付け後に確認してから旧フォルダを削除する。

const PB_TYPE = 'com.apple.Safari.bookmarkDictionaryList';
const FOLDER = 'WebBookmarkTypeList';
const LEAF = 'WebBookmarkTypeLeaf';
const RESERVED = ['BookmarksBar', 'BookmarksMenu', 'com.apple.ReadingList'];

function validateHost(value) {
    if (typeof value !== 'string' || value.length > 253 ||
        !/^[A-Za-z0-9.-]+$/.test(value) ||
        value.split('.').some(label => !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))) {
        throw Error('ドメイン名のみ指定してください（例: old.example.com）。');
    }
    return value;
}

function replaceHost(url, oldHost, newHost) {
    // URLを再シリアライズせず、HTTP(S)のホスト部分だけ置換する。
    const match = /^(https?:\/\/)([^/?#]*)([\s\S]*)$/i.exec(url);
    if (!match) return url;
    const authority = /^([A-Za-z0-9.-]+)(:\d+)?$/.exec(match[2]);
    if (!authority || authority[1].toLowerCase() !== oldHost.toLowerCase()) {
        return url;
    }
    return match[1] + newHost + (authority[2] || '') + match[3];
}

function makeReplacement(source, oldHost, newHost, uuid) {
    validateHost(oldHost);
    validateHost(newHost);
    if (oldHost.toLowerCase() === newHost.toLowerCase()) {
        throw Error('変更前と変更後のドメインが同じです。');
    }
    if (!Array.isArray(source) || source.length !== 1 ||
        !source[0] || source[0].WebBookmarkType !== FOLDER ||
        typeof source[0].Title !== 'string' || !source[0].Title ||
        RESERVED.includes(source[0].Title)) {
        throw Error('Safariで通常のブックマークフォルダを1つだけコピーしてください。');
    }
    let total = 0;
    let changed = 0;
    let folders = 0;

    function copyNode(node, top) {
        if (!node || typeof node !== 'object') throw Error('不正なブックマークデータです。');
        if (node.WebBookmarkType === FOLDER) {
            if (typeof node.Title !== 'string' ||
                !Array.isArray(node.Children) ||
                RESERVED.includes(node.Title)) {
                throw Error('未対応の特殊フォルダを検出しました。処理を中止します。');
            }
            folders++;
            return {
                WebBookmarkType: FOLDER,
                WebBookmarkUUID: uuid(),
                Title: top ? node.Title + '（URL変更確認用）' : node.Title,
                Children: node.Children.map(child => copyNode(child, false))
            };
        }
        if (node.WebBookmarkType === LEAF) {
            if (typeof node.URLString !== 'string' ||
                !node.URIDictionary || typeof node.URIDictionary.title !== 'string' ||
                node.ReadingList) {
                throw Error('未対応のブックマークを検出しました。処理を中止します。');
            }
            total++;
            const newUrl = replaceHost(node.URLString, oldHost, newHost);
            if (newUrl !== node.URLString) changed++;
            return {
                WebBookmarkType: LEAF,
                WebBookmarkUUID: uuid(),
                URLString: newUrl,
                URIDictionary: { title: node.URIDictionary.title }
            };
        }
        throw Error('未対応の項目タイプ: ' + String(node.WebBookmarkType));
    }

    const result = [copyNode(source[0], true)];
    if (changed === 0) {
        throw Error('対象URLは0件です。クリップボードは変更していません。');
    }
    return { result, total, changed, folders };
}

function run(argv) {
    if (argv.length !== 2) {
        throw Error('使い方: osascript -l JavaScript safari-bookmark-url-replace.js 変更前ドメイン 変更後ドメイン');
    }
    ObjC.import('Foundation');
    ObjC.import('AppKit');
    const pb = $.NSPasteboard.generalPasteboard;
    const types = ObjC.deepUnwrap(pb.types);
    if (!Array.isArray(types) || !types.includes(PB_TYPE)) {
        throw Error('Safariのブックマークフォルダをコピーしてから実行してください。');
    }

    const current = pb.propertyListForType(PB_TYPE);
    const source = ObjC.deepUnwrap(current);
    const uuid = () => ObjC.unwrap($.NSUUID.UUID.UUIDString);
    const processed = makeReplacement(source, argv[0], argv[1], uuid);

    // Safariで実証済みのプロパティリスト形式。Sync/ServerIDはコピーしない。
    const bytes = $(JSON.stringify(processed.result))
        .dataUsingEncoding($.NSUTF8StringEncoding);
    const plist = $.NSJSONSerialization.JSONObjectWithDataOptionsError(bytes, 0, null);
    if (!plist) throw Error('クリップボード用データの生成に失敗しました。');

    pb.clearContents;
    if (!pb.setPropertyListForType(plist, PB_TYPE)) {
        throw Error('クリップボードへの書き込みに失敗しました。Safariからコピーし直してください。');
    }
    const actual = ObjC.deepUnwrap(pb.propertyListForType(PB_TYPE));
    // プロパティリストの辞書のキー順は保証されないため、再帰的に比較する。
    function stable(value) {
        if (Array.isArray(value)) return value.map(stable);
        if (value && typeof value === 'object') {
            return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
        }
        return value;
    }
    if (JSON.stringify(stable(actual)) !== JSON.stringify(stable(processed.result))) {
        throw Error('書き込んだデータの検証に失敗しました。貼り付けずにコピーし直してください。');
    }
    return [
        '準備完了',
        'フォルダ: ' + processed.result[0].Title,
        'ブックマーク総数: ' + processed.total,
        'URL変更件数: ' + processed.changed,
        'フォルダ数: ' + processed.folders,
        '変更: ' + argv[0] + ' → ' + argv[1],
        'Safariで貼り付け、内容を確認してください。元フォルダは削除していません。'
    ].join('\n');
}
