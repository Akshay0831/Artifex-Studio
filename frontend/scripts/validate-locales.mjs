import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const localeDirectory = fileURLToPath(new URL('../src/i18n/locales/', import.meta.url));
const featuresDirectory = fileURLToPath(new URL('../src/features/', import.meta.url));
const localeFiles = (await readdir(localeDirectory))
  .filter(file => file.endsWith('.json'))
  .sort();

function parseUniqueJson(source, fileName) {
  const value = JSON.parse(source);
  let position = 0;

  const skipWhitespace = () => {
    while (/\s/.test(source[position] ?? '')) position += 1;
  };

  const readString = () => {
    const start = position;
    position += 1;
    while (position < source.length) {
      const character = source[position];
      position += 1;
      if (character === '\\') {
        position += 1;
      } else if (character === '"') {
        break;
      }
    }
    return JSON.parse(source.slice(start, position));
  };

  const visit = (path = []) => {
    skipWhitespace();
    if (source[position] === '{') {
      position += 1;
      skipWhitespace();
      const keys = new Set();
      if (source[position] === '}') {
        position += 1;
        return;
      }

      while (position < source.length) {
        skipWhitespace();
        const key = readString();
        const keyPath = [...path, key].join('.');
        if (keys.has(key)) {
          throw new Error(`${fileName}: duplicate key "${key}" at ${keyPath}`);
        }
        keys.add(key);
        skipWhitespace();
        position += 1;
        visit([...path, key]);
        skipWhitespace();
        if (source[position] === '}') {
          position += 1;
          return;
        }
        position += 1;
      }
      return;
    }

    if (source[position] === '[') {
      position += 1;
      skipWhitespace();
      if (source[position] === ']') {
        position += 1;
        return;
      }
      while (position < source.length) {
        visit(path);
        skipWhitespace();
        if (source[position] === ']') {
          position += 1;
          return;
        }
        position += 1;
      }
      return;
    }

    if (source[position] === '"') {
      readString();
      return;
    }

    while (position < source.length && !/[\s,}\]]/.test(source[position])) {
      position += 1;
    }
  };

  visit();
  return value;
}

function validateLocale(value, schema, locale, path = []) {
  if (typeof schema === 'string') {
    if (typeof value !== 'string') {
      throw new Error(`${locale}: expected a string at ${path.join('.')}`);
    }
    return;
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${locale}: expected an object at ${path.join('.') || '<root>'}`);
  }

  for (const [key, child] of Object.entries(value)) {
    if (!Object.hasOwn(schema, key)) {
      throw new Error(`${locale}: unknown key at ${[...path, key].join('.')}`);
    }
    validateLocale(child, schema[key], locale, [...path, key]);
  }
}

if (!localeFiles.includes('en.json')) {
  throw new Error('Missing canonical locale file: en.json');
}

const resources = new Map();
for (const file of localeFiles) {
  const source = await readFile(new URL(`../src/i18n/locales/${file}`, import.meta.url), 'utf8');
  resources.set(file.slice(0, -5), parseUniqueJson(source, file));
}

const canonical = resources.get('en');
for (const [locale, resource] of resources) {
  validateLocale(resource, canonical, `${locale}.json`);
}

const supportedLocales = new Set(resources.keys());
const featureEntries = await readdir(featuresDirectory, { withFileTypes: true });
let featureLocaleCount = 0;

for (const feature of featureEntries.filter(entry => entry.isDirectory())) {
  const featureLocaleDirectory = path.join(featuresDirectory, feature.name, 'locales');
  let featureFiles;
  try {
    featureFiles = (await readdir(featureLocaleDirectory))
      .filter(file => file.endsWith('.json'))
      .sort();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
    throw error;
  }

  if (!featureFiles.includes('en.json')) {
    throw new Error(`${feature.name}/locales: missing canonical en.json`);
  }

  const featureResources = new Map();
  for (const file of featureFiles) {
    const locale = file.slice(0, -5);
    if (!supportedLocales.has(locale)) {
      throw new Error(`${feature.name}/locales/${file}: locale is not registered by Core`);
    }
    const filePath = path.join(featureLocaleDirectory, file);
    featureResources.set(
      locale,
      parseUniqueJson(await readFile(filePath, 'utf8'), `${feature.name}/locales/${file}`),
    );
  }

  const featureCanonical = featureResources.get('en');
  for (const [locale, resource] of featureResources) {
    validateLocale(resource, featureCanonical, `${feature.name}/locales/${locale}.json`);
  }
  featureLocaleCount += featureResources.size;
}

console.log(
  `Validated ${resources.size} Core locale files and ${featureLocaleCount} extension locale files; missing translations use the configured English fallback.`,
);
