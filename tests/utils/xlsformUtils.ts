import * as XLSX from 'xlsx';
import { CollectionForm, FormField, FormFieldType } from '../types';

export interface ParsedXlsFormResult {
  title: string;
  fields: FormField[];
  warnings: string[];
}

export interface FormValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

function sanitizeVarName(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function mapXlsTypeToFieldType(rawType: string): {
  fieldType: FormFieldType;
  listName?: string;
} {
  const normalized = String(rawType || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalized.startsWith('select_one ')) {
    return { fieldType: 'select', listName: normalized.slice('select_one '.length).trim() };
  }
  if (normalized.startsWith('select one ')) {
    return { fieldType: 'select', listName: normalized.slice('select one '.length).trim() };
  }
  if (normalized.startsWith('select_multiple ')) {
    return { fieldType: 'checkbox', listName: normalized.slice('select_multiple '.length).trim() };
  }
  if (normalized.startsWith('select multiple ')) {
    return { fieldType: 'checkbox', listName: normalized.slice('select multiple '.length).trim() };
  }
  if (['integer', 'int', 'decimal', 'number', 'range'].includes(normalized)) {
    return { fieldType: 'number' };
  }
  if (['date', 'datetime', 'today'].includes(normalized)) {
    return { fieldType: 'date' };
  }
  if (['geopoint', 'geotrace', 'geoshape', 'gps'].includes(normalized)) {
    return { fieldType: 'gps' };
  }
  if (['image', 'photo'].includes(normalized)) {
    return { fieldType: 'photo' };
  }
  if (normalized === 'calculate') {
    return { fieldType: 'calculated' };
  }
  return { fieldType: 'text' };
}

function mapFieldTypeToXlsType(field: FormField, listName: string): string {
  switch (field.fieldType) {
    case 'number':
      return 'integer';
    case 'date':
      return 'date';
    case 'gps':
      return 'geopoint';
    case 'photo':
      return 'image';
    case 'calculated':
      return 'calculate';
    case 'select':
    case 'radio':
      return `select_one ${listName}`;
    case 'checkbox':
      return `select_multiple ${listName}`;
    default:
      return 'text';
  }
}

export function parseXlsFormWorkbook(
  buffer: ArrayBuffer,
  fallbackTitle = 'Imported XLSForm Survey'
): ParsedXlsFormResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  const warnings: string[] = [];

  const surveySheetName = wb.SheetNames.find(n => n.toLowerCase() === 'survey') || wb.SheetNames[0];
  const choicesSheetName = wb.SheetNames.find(n => n.toLowerCase() === 'choices');
  const settingsSheetName = wb.SheetNames.find(n => n.toLowerCase() === 'settings');

  if (!surveySheetName) {
    throw new Error('Invalid XLSForm workbook: Missing "survey" worksheet.');
  }

  const surveyRows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[surveySheetName], {
    defval: ''
  });
  const choiceRows = choicesSheetName
    ? XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[choicesSheetName], { defval: '' })
    : [];
  const settingsRows = settingsSheetName
    ? XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[settingsSheetName], { defval: '' })
    : [];

  // Map choices by list_name
  const choicesByList = new Map<string, string[]>();
  for (const row of choiceRows) {
    const listName = String(row.list_name || row['list name'] || '').trim().toLowerCase();
    if (!listName) continue;
    const labelKey = Object.keys(row).find(k => k.toLowerCase() === 'label' || k.toLowerCase().startsWith('label::'));
    const labelVal = String((labelKey ? row[labelKey] : row.name) || '').trim();
    if (!labelVal) continue;
    const arr = choicesByList.get(listName) || [];
    arr.push(labelVal);
    choicesByList.set(listName, arr);
  }

  let title = fallbackTitle;
  if (settingsRows[0]?.form_title) {
    title = String(settingsRows[0].form_title).trim();
  }

  const fields: FormField[] = [];
  const groupStack: string[] = [];

  surveyRows.forEach((row, idx) => {
    const rawType = String(row.type || '').trim();
    const normType = rawType.toLowerCase().replace(/\s+/g, '_');
    const rawName = String(row.name || '').trim();

    if (!rawType) return;

    if (normType === 'begin_group' || normType === 'begin_repeat') {
      const grpLabel = String(row.label || row['label::English'] || rawName || `Section ${groupStack.length + 1}`).trim();
      groupStack.push(grpLabel);
      return;
    }
    if (normType === 'end_group' || normType === 'end_repeat') {
      groupStack.pop();
      return;
    }
    if (['start', 'end', 'deviceid', 'subscriberid', 'simserial', 'phonenumber', 'note'].includes(normType) && !row.label) {
      return;
    }

    const { fieldType, listName } = mapXlsTypeToFieldType(rawType);
    const translations: Record<string, string> = {};
    let primaryLabel = String(row.label || '').trim();

    for (const key of Object.keys(row)) {
      const lower = key.toLowerCase();
      if (lower.startsWith('label::') && String(row[key] || '').trim()) {
        const lang = key.slice('label::'.length).trim();
        const text = String(row[key]).trim();
        translations[lang] = text;
        if (!primaryLabel) primaryLabel = text;
      }
    }

    if (!primaryLabel) {
      primaryLabel = rawName || `Question ${idx + 1}`;
    }

    const hintKey = Object.keys(row).find(k => k.toLowerCase() === 'hint' || k.toLowerCase().startsWith('hint::'));
    const helpText = hintKey ? String(row[hintKey] || '').trim() || undefined : undefined;
    const reqVal = String(row.required || '').trim().toLowerCase();
    const required = reqVal === 'yes' || reqVal === 'true' || reqVal === '1';

    const options = listName ? choicesByList.get(listName) || [] : undefined;
    if (listName && (!options || options.length === 0)) {
      warnings.push(`Question "${primaryLabel}" references choice list "${listName}" which has no rows in the choices tab.`);
    }

    const qName = sanitizeVarName(rawName, `q_${idx + 1}`);
    fields.push({
      id: `f_${Date.now()}_${idx}_${qName}`,
      koboQuestionName: qName,
      label: primaryLabel,
      fieldType,
      required,
      options,
      choiceListName: listName,
      helpText,
      groupName: groupStack.length > 0 ? groupStack[groupStack.length - 1] : undefined,
      relevant: String(row.relevant || '').trim() || undefined,
      constraintExpr: String(row.constraint || '').trim() || undefined,
      constraintMessage: String(row.constraint_message || row['constraint_message::English'] || '').trim() || undefined,
      translations: Object.keys(translations).length > 0 ? translations : undefined
    });
  });

  if (fields.length === 0) {
    warnings.push('No valid survey questions were parsed from the uploaded XLSForm.');
  }

  return { title, fields, warnings };
}

export function exportFormToXlsFormWorkbook(form: CollectionForm): ArrayBuffer {
  const langCodes = Array.from(
    new Set(
      form.fields.flatMap(f => (f.translations ? Object.keys(f.translations) : []))
    )
  );

  const surveyRows: Record<string, any>[] = [];
  const choicesRows: Record<string, any>[] = [];
  let activeGroup: string | undefined;

  form.fields.forEach((field, idx) => {
    const grp = field.groupName?.trim() || undefined;
    if (activeGroup && grp !== activeGroup) {
      surveyRows.push({ type: 'end_group', name: `end_${sanitizeVarName(activeGroup, 'group')}` });
      activeGroup = undefined;
    }
    if (grp && grp !== activeGroup) {
      const grpRow: Record<string, any> = {
        type: 'begin_group',
        name: `grp_${sanitizeVarName(grp, `section_${idx + 1}`)}`,
        label: grp
      };
      surveyRows.push(grpRow);
      activeGroup = grp;
    }

    const qName = sanitizeVarName(field.koboQuestionName || field.id, `q_${idx + 1}`);
    const listName = field.choiceListName || `list_${qName}`;
    const xlsType = mapFieldTypeToXlsType(field, listName);

    const row: Record<string, any> = {
      type: xlsType,
      name: qName,
      label: field.label,
      hint: field.helpText || '',
      required: field.required ? 'yes' : 'no',
      relevant: field.relevant || '',
      constraint: field.constraintExpr || '',
      constraint_message: field.constraintMessage || ''
    };

    for (const lang of langCodes) {
      row[`label::${lang}`] = field.translations?.[lang] || field.label;
    }

    surveyRows.push(row);

    if (['select', 'radio', 'checkbox'].includes(field.fieldType) && Array.isArray(field.options)) {
      field.options.forEach((opt, optIdx) => {
        const optName = sanitizeVarName(opt, `opt_${optIdx + 1}`);
        choicesRows.push({
          list_name: listName,
          name: optName,
          label: opt
        });
      });
    }
  });

  if (activeGroup) {
    surveyRows.push({ type: 'end_group', name: `end_${sanitizeVarName(activeGroup, 'group')}` });
  }

  const settingsRows = [
    {
      form_title: form.title,
      id_string: form.id,
      version: `v${form.version}`
    }
  ];

  const wb = XLSX.utils.book_new();
  const wsSurvey = XLSX.utils.json_to_sheet(surveyRows);
  const wsChoices = XLSX.utils.json_to_sheet(
    choicesRows.length > 0 ? choicesRows : [{ list_name: '', name: '', label: '' }]
  );
  const wsSettings = XLSX.utils.json_to_sheet(settingsRows);

  XLSX.utils.book_append_sheet(wb, wsSurvey, 'survey');
  XLSX.utils.book_append_sheet(wb, wsChoices, 'choices');
  XLSX.utils.book_append_sheet(wb, wsSettings, 'settings');

  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

export function validateFormForDeployment(form: CollectionForm): FormValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!form.title.trim()) {
    errors.push('Form title is required before deployment.');
  }
  if (!form.fields || form.fields.length === 0) {
    errors.push('Form must include at least one question before deployment.');
  }

  const seenNames = new Set<string>();
  let mappedCount = 0;

  form.fields.forEach((f, idx) => {
    const qName = sanitizeVarName(f.koboQuestionName || f.id, `q_${idx + 1}`);
    if (seenNames.has(qName)) {
      errors.push(`Duplicate XLSForm question variable name "${qName}".`);
    }
    seenNames.add(qName);

    if (!f.label.trim()) {
      errors.push(`Question #${idx + 1} has an empty label.`);
    }
    if (['select', 'radio', 'checkbox'].includes(f.fieldType) && (!f.options || f.options.length === 0)) {
      errors.push(`Multiple-choice question "${f.label || qName}" must define at least one answer choice.`);
    }
    if (f.mappedIndicatorId) mappedCount += 1;
  });

  if (mappedCount === 0) {
    warnings.push('No questions are linked to MEAL indicators yet; submissions will not automatically feed indicator tracking until mapped.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

export function evaluateRelevantExpression(
  expr: string | undefined,
  answers: Record<string, any>,
  fields: FormField[]
): boolean {
  if (!expr || !expr.trim()) return true;

  const lookupValueByVar = (varName: string): any => {
    const target = fields.find(
      f => f.koboQuestionName === varName || f.id === varName
    );
    return target ? answers[target.id] : answers[varName];
  };

  const evaluateSingleClause = (clause: string): boolean => {
    const trimmed = clause.trim();

    // selected(${q}, 'choice')
    const selMatch = trimmed.match(/^selected\(\s*\$\{([^}]+)\}\s*,\s*['"]([^'"]*)['"]\s*\)$/i);
    if (selMatch) {
      const val = lookupValueByVar(selMatch[1].trim());
      if (Array.isArray(val)) return val.includes(selMatch[2]);
      return String(val || '').split(/\s+/).includes(selMatch[2]);
    }

    // ${q} op value
    const cmpMatch = trimmed.match(/^\$\{([^}]+)\}\s*(=|!=|>=|<=|>|<)\s*(.+)$/);
    if (!cmpMatch) return true; // Keep visible if unsupported complex XPath expression

    const [, rawVar, op, rawRight] = cmpMatch;
    const leftRaw = lookupValueByVar(rawVar.trim());
    const rightClean = rawRight.trim().replace(/^['"]|['"]$/g, '');

    if (op === '=') return String(leftRaw ?? '') === rightClean;
    if (op === '!=') return String(leftRaw ?? '') !== rightClean;

    const lNum = Number(leftRaw);
    const rNum = Number(rightClean);
    if (!Number.isFinite(lNum) || !Number.isFinite(rNum)) return false;

    if (op === '>') return lNum > rNum;
    if (op === '>=') return lNum >= rNum;
    if (op === '<') return lNum < rNum;
    if (op === '<=') return lNum <= rNum;
    return true;
  };

  if (/\s+or\s+/i.test(expr)) {
    return expr.split(/\s+or\s+/i).some(part => evaluateRelevantExpression(part, answers, fields));
  }
  if (/\s+and\s+/i.test(expr)) {
    return expr.split(/\s+and\s+/i).every(part => evaluateSingleClause(part));
  }
  return evaluateSingleClause(expr);
}
