const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../safari-bookmark-url-replace.js'), 'utf8'), context);
const { replaceHost, makeReplacement } = context;

const leaf = (title, url) => ({
    WebBookmarkType: 'WebBookmarkTypeLeaf',
    WebBookmarkUUID: 'old',
    URLString: url,
    URIDictionary: { title },
    Sync: { ServerID: 'example-server-id' }
});

const fixture = () => [{
    WebBookmarkType: 'WebBookmarkTypeList',
    Title: 'テスト',
    Sync: { ServerID: 'example-folder-id' },
    Children: [
        leaf('同名', 'https://old.example.com/a?x=old.example.com'),
        leaf('同名', 'http://old.example.com:8080/b#c'),
        leaf('外部', 'https://old.example.com.evil.test/'),
        { WebBookmarkType: 'WebBookmarkTypeList', Title: 'サブ', Children: [
            leaf('同名', 'https://OLD.example.com/c'),
            leaf('保持', 'https://example.org/old.example.com')
        ] }
    ]
}];

test('exact host replacement preserves URL components', () => {
    assert.equal(replaceHost('https://old.example.com:443/a?q=old.example.com#x', 'old.example.com', 'new.example.com'),
        'https://new.example.com:443/a?q=old.example.com#x');
    assert.equal(replaceHost('http://OLD.example.com', 'old.example.com', 'new.example.com'), 'http://new.example.com');
});

test('does not replace partial host, path, userinfo or non-HTTP URL', () => {
    for (const url of ['https://old.example.com.evil.test/', 'https://example.org/old.example.com',
        'https://old.example.com:123@evil.test/x', 'ftp://old.example.com/a']) {
        assert.equal(replaceHost(url, 'old.example.com', 'new.example.com'), url);
    }
});

test('preserves duplicate names, hierarchy, order and original source', () => {
    const source = fixture();
    const original = JSON.stringify(source);
    let n = 0;
    const { result, total, changed, folders } = makeReplacement(source, 'old.example.com', 'new.example.com', () => String(++n));
    assert.equal(total, 5);
    assert.equal(changed, 3);
    assert.equal(folders, 2);
    assert.equal(result[0].Title, 'テスト（URL変更確認用）');
    const c = result[0].Children;
    assert.equal(c[0].URIDictionary.title, '同名');
    assert.equal(c[1].URIDictionary.title, '同名');
    assert.equal(c[0].URLString, 'https://new.example.com/a?x=old.example.com');
    assert.equal(c[1].URLString, 'http://new.example.com:8080/b#c');
    assert.equal(c[2].URLString, 'https://old.example.com.evil.test/');
    assert.equal(c[3].Title, 'サブ');
    assert.equal(c[3].Children[0].URLString, 'https://new.example.com/c');
    assert.equal(c[3].Children[1].URLString, 'https://example.org/old.example.com');
    assert.equal(JSON.stringify(source), original);
    assert.equal(c[0].Sync, undefined);
    assert.equal(result[0].Sync, undefined);
    assert.notEqual(c[0].WebBookmarkUUID, c[1].WebBookmarkUUID);
});

test('rejects invalid host, unchanged host, no match, or unsupported input', () => {
    const source = fixture();
    const uuid = () => 'test-id';
    assert.throws(() => makeReplacement(source, 'https://old.example.com', 'new.example.com', uuid), /ドメイン/);
    assert.throws(() => makeReplacement(source, 'OLD.example.com', 'old.example.com', uuid), /同じ/);
    assert.throws(() => makeReplacement(source, 'missing.example.com', 'new.example.com', uuid), /0件/);
    assert.throws(() => makeReplacement([], 'old.example.com', 'new.example.com', uuid), /フォルダ/);
    assert.throws(() => makeReplacement([{ ...source[0], Title: 'BookmarksBar' }], 'old.example.com', 'new.example.com', uuid), /フォルダ/);
});
