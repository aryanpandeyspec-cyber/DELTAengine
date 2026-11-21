const fs = require('fs');
const content = fs.readFileSync('backend/server.js', 'utf8');
const lines = content.split('\n');
const routes = [];

lines.forEach((line, idx) => {
  const trimmed = line.trim();
  const m = trimmed.match(/^app\.(get|post|put|delete|patch)\s*\(\s*(\[[^\]]+\]|'[^']+'|"[^"]+")/);
  if (m) {
    routes.push({
      line: idx + 1,
      method: m[1].toUpperCase(),
      path: m[2],
      fullLine: trimmed
    });
  }
});

console.log(`Total routes found: ${routes.length}`);
routes.forEach(r => {
  const hasAuth = r.fullLine.includes('authenticateToken');
  const roleMatch = r.fullLine.match(/requireRole\s*\(\s*(\[[^\]]+\])/);
  const roles = roleMatch ? roleMatch[1] : (hasAuth ? '[AUTH_ONLY]' : '[PUBLIC/UNGUARDED]');
  console.log(`${String(r.line).padStart(4)}: ${r.method.padEnd(6)} ${r.path.padEnd(42)} ${roles.padEnd(30)}`);
});
