/* 语法检查：对所有源码和构建/测试脚本跑 node --check，不执行代码 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const files = [];

function walk(dir) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
    const fp = path.join(dir, d.name);
    if (d.isDirectory()) walk(fp);
    else if (/\.js$/.test(d.name)) files.push(fp);
  });
}

['main.js', 'preload.js'].forEach((f) => {
  const fp = path.join(root, f);
  if (fs.existsSync(fp)) files.push(fp);
});
['src', 'lib', 'tests', 'build'].forEach((d) => {
  const fp = path.join(root, d);
  if (fs.existsSync(fp)) walk(fp);
});

let bad = 0;
files.forEach((fp) => {
  try {
    execFileSync(process.execPath, ['--check', fp], { stdio: 'pipe' });
  } catch (e) {
    bad++;
    console.error('语法错误: ' + path.relative(root, fp));
    if (e.stderr) console.error(String(e.stderr));
  }
});

console.log('语法检查 ' + files.length + ' 个文件：' + (bad ? bad + ' 个错误' : '全部通过'));
process.exit(bad ? 1 : 0);
