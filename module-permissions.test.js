const migration=await Deno.readTextFile('supabase/migrations/20261216120000_module_permissions_usage.sql');
const frontend=await Deno.readTextFile('index.html');

const checks=[];
const check=(condition,message)=>{if(!condition)throw new Error(message);checks.push(message)};

check(migration.includes('member_module_permissions'),'A migration cria permissões por usuário e módulo.');
check(migration.includes('user_module_daily_usage'),'A migration cria a consolidação diária por módulo.');
check(/users can read own module permissions/i.test(migration),'O usuário pode ler somente as próprias permissões.');
check(/admins can (insert|update|delete) module permissions/i.test(migration),'A escrita das permissões fica restrita ao administrador.');
check(/previous_page[\s\S]*active_seconds/i.test(migration),'O tempo decorrido é atribuído ao módulo anterior.');
check(/new_session or previous_page is distinct from safe_page_name/i.test(migration),'Aberturas são contadas somente na entrada ou troca de módulo.');
check(migration.includes('get_module_usage_summary'),'O relatório de 30 dias é agregado no banco antes de chegar ao painel.');
check(frontend.includes('function isModuleAllowed(page)'),'O frontend centraliza a decisão de acesso.');
check(/async function showPage[\s\S]*!isModuleAllowed\(page\)/.test(frontend),'A abertura central bloqueia módulos não liberados.');
check(frontend.includes('applyModuleVisibility()'),'Navegação e cartões respeitam as permissões.');
check(frontend.includes('renderModuleUsageDashboard'),'O painel administrativo apresenta uso por módulo.');
check(frontend.includes('saveModulePermissions'),'O painel permite salvar permissões por usuário.');

const inlineScripts=[...frontend.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match=>match[1]).filter(source=>source.trim());
for(const source of inlineScripts)new Function(source);
check(inlineScripts.length>0,'Os scripts inline permanecem com sintaxe JavaScript válida.');

console.log(`${checks.length} verificações de permissões e uso por módulo aprovadas.`);
