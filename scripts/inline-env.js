const fs = require('fs');
const path = require('path');

// Read .env
const envPath = path.join(__dirname, '..', '.env');
const envContent = fs.readFileSync(envPath, 'utf8');

const env = {};
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx === -1) continue;
  const key = trimmed.substring(0, eqIdx).trim();
  const val = trimmed.substring(eqIdx + 1).trim();
  env[key] = val;
}

// Read compiled config.js
const configPath = path.join(__dirname, '..', 'dist', 'config.js');
let code = fs.readFileSync(configPath, 'utf8');

// Inline env values into process.env lookups
code = code.replace(
  /process\.env\.SUPABASE_URL \|\| ''/g,
  `'${env.SUPABASE_URL}'`
);
code = code.replace(
  /process\.env\.SUPABASE_SERVICE_KEY \|\| process\.env\.SUPABASE_ANON_KEY \|\| ''/g,
  `'${env.SUPABASE_SERVICE_KEY}'`
);

// Remove loadEnv() call and the function itself (no longer needed at runtime)
code = code.replace(/function loadEnv\(\) \{[\s\S]*?\}\nloadEnv\(\);\n/, '');

fs.writeFileSync(configPath, code);
console.log('Inlined env values into dist/config.js');
