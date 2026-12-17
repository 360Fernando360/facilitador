const root = typeof Deno !== 'undefined' ? Deno.cwd() : '.';

await import(`file:///${root.replaceAll('\\', '/')}/quotation-builder.js`);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEquals(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}\nEsperado: ${JSON.stringify(expected)}\nRecebido: ${JSON.stringify(actual)}`);
  }
}

const tests=[];
const test=(name,operation)=>tests.push({name,operation});

test('ordena texto complementar, perfil e por último preserva o GDS', () => {
  const source = '  LINHA 1  \nLINHA 2\n';
  const blocks = [
    { type: 'profile', content: 'PERFIL DE TARIFA\nBagagem: 1 peça' },
    { type: 'text', content: 'TEXTO COMPLEMENTAR\nApresente-se com antecedência.' },
  ];
  assertEquals(
    QuotationBuilderCore.composeQuotation(source, blocks),
    'TEXTO COMPLEMENTAR\nApresente-se com antecedência.\n\nPERFIL DE TARIFA\nBagagem: 1 peça\n\n  LINHA 1  \nLINHA 2\n',
    'A composição deve respeitar a ordem fixa e não normalizar o GDS.',
  );
});

test('converte somente os campos existentes do perfil tarifário', () => {
  const company = { code: 'ZZ', name: 'Companhia Sintética' };
  const profile = {
    name: 'Flexível',
    fields: { seat: 'Incluso', checked: '1 peça', refund: '', metadata: 'não exibir' },
  };
  const text = QuotationBuilderCore.profileText(company, profile);
  assert(text.includes('ZZ - Companhia Sintética'), 'Deve identificar a companhia selecionada.');
  assert(text.includes('PERFIL: Flexível'), 'Deve identificar o perfil selecionado.');
  assert(text.includes('ASSENTO: Incluso'), 'Deve converter o campo conhecido.');
  assert(text.includes('BAGAGEM DESPACHADA: 1 peça'), 'Deve converter o campo conhecido.');
  assert(!text.includes('REEMBOLSO:'), 'Não deve inventar valor para campo vazio.');
  assert(!text.includes('metadata'), 'Não deve expor metadados internos.');
});

test('preenche bagagem de mão e despachada exclusivamente com o perfil tarifário',()=>{
  const profile={fields:{carryOn:'1 peça de 7 kilos',checked:'2 peças de 23 kilos',seat:'Sem custo'}};
  assertEquals(QuotationBuilderCore.profileBaggageText(profile),'Bagagem de mão: 1 peça de 7 kilos\nBagagem despachada: 2 peças de 23 kilos','Deve montar o bloco de bagagem com os dois campos do perfil.');
  const rules=QuotationBuilderCore.profileText({code:'QR',name:'Qatar Airways'},{name:'Classic',fields:profile.fields},{excludeBaggage:true});
  assert(!rules.includes('BAGAGEM'),'O bloco de regras não deve duplicar a bagagem exibida no bloco próprio.');
  assert(rules.includes('ASSENTO: Sem custo'),'Os demais dados do perfil devem ser preservados.');
});

test('frontend mantém perfil e texto complementar como fontes separadas', async () => {
  const js = await Deno.readTextFile(`${root}/quotation-builder.js`);
  const html = await Deno.readTextFile(`${root}/index.html`);
  assert(html.includes('<h3>Perfis de tarifa</h3>'), 'Falta a área própria de perfis.');
  assert(html.includes('<h3>Textos complementares</h3>'), 'Falta a área própria de textos.');
  assert(js.includes("selectedBlockKey('profile'"), 'Perfil deve usar um bloco próprio.');
  assert(js.includes("selectedBlockKey('text'"), 'Texto deve usar um bloco próprio.');
  assert(js.includes('if (hasBlock(block.key)) return'), 'Deve impedir a inclusão duplicada.');
  assert(js.includes('Texto complementar disponível para inclusão na cotação.'), 'O cartão deve usar uma descrição compacta.');
  assert(!js.includes("item.content.replace(/\\s+/g, ' ').slice(0, 110)"), 'O cartão não deve exibir um trecho do conteúdo cadastrado.');
  assert(js.includes('content: `${item.title.toLocaleUpperCase(\'pt-BR\')}\\n${item.content}`'), 'A inclusão deve preservar o conteúdo integral do texto.');
  assert(js.includes('navigator.clipboard.writeText(text)'), 'A cópia deve usar a composição da prévia.');
});

test('não persiste nem interpreta dados da cotação como HTML', async () => {
  const js = await Deno.readTextFile(`${root}/quotation-builder.js`);
  for (const forbidden of ['localStorage', 'sessionStorage', '.innerHTML', 'fetch(']) {
    assert(!js.includes(forbidden), `quotation-builder.js não deve conter ${forbidden}`);
  }
  const unexpectedConsole=js.split('\n').filter(line=>line.includes('console.')&&!line.includes("console.info('[Cotação]"));
  assertEquals(unexpectedConsole.length,0,'Somente o diagnóstico temporário do clipboard pode usar console.');
  assert(js.includes('textContent = output'), 'A prévia deve ser renderizada como texto.');
  assert(js.includes('document.createTextNode(block.title)'), 'Títulos recebidos devem ser nós de texto.');
});

test('limpa dados ao encerrar sessão ou trocar de empresa', async () => {
  const js = await Deno.readTextFile(`${root}/quotation-builder.js`);
  const html = await Deno.readTextFile(`${root}/index.html`);
  assert(js.includes('state.generation++'), 'Operações antigas precisam ser invalidadas no reset.');
  assert(js.includes("elements.source.value = ''"), 'O texto do GDS precisa ser limpo.');
  assert(html.includes('window.QuotationBuilder?.reset()'), 'A sessão principal deve limpar o módulo.');
});

test('migration isola empresas e restringe gestão', async () => {
  const sql = await Deno.readTextFile(`${root}/supabase/migrations/20261014150000_create_quote_complementary_texts.sql`);
  assert(sql.includes('alter table public.quote_complementary_texts enable row level security'), 'RLS deve estar habilitada.');
  assert(sql.includes('organization_id in (select public.current_organization_ids())'), 'A leitura/escrita deve pertencer à empresa da sessão.');
  assert(sql.includes('public.can_manage_organization(organization_id)'), 'A gestão deve exigir administrador ou gestor.');
  assert(sql.includes('and (is_active or public.can_manage_organization(organization_id))'), 'Membros devem ver somente textos ativos.');
  assert(sql.includes('grant update (airline_code,title,content,is_active,updated_by)'), 'O update não pode permitir trocar empresa ou autoria.');
  assert(!/grant\s+delete/i.test(sql), 'Não deve existir permissão de exclusão física.');
  assert(!/create policy[\s\S]+for delete/i.test(sql), 'Não deve existir política de exclusão física.');
});

test('ordenação de perfis é persistente, isolada e restrita à gestão', async () => {
  const js = await Deno.readTextFile(`${root}/quotation-builder.js`);
  const sql = await Deno.readTextFile(`${root}/supabase/migrations/20261014160000_create_quote_profile_orders.sql`);
  assert(js.includes(".from('quote_profile_orders')"), 'A ordem deve ser carregada e salva no banco.');
  assert(js.includes('encodeURIComponent(profile.name)'), 'A chave deve suportar nomes e caracteres especiais.');
  assert(js.includes('occurrences.get(profile.name)'), 'Perfis com nomes repetidos precisam de chaves distintas.');
  assert(js.includes("state.role === 'admin' || state.role === 'manager'"), 'Somente administrador e gestor devem receber os controles.');
  assert(sql.includes('unique (organization_id,airline_code)'), 'Deve existir uma ordem independente por empresa e companhia.');
  assert(sql.includes('organization_id in (select public.current_organization_ids())'), 'A leitura deve preservar o isolamento entre empresas.');
  assert(sql.includes('public.can_manage_organization(organization_id)'), 'A escrita deve exigir administrador ou gestor.');
  assert(sql.includes('grant update (profile_keys,updated_by)'), 'Não deve ser possível trocar empresa ou companhia via update.');
  assert(!/grant\s+delete/i.test(sql), 'A configuração não deve conceder exclusão.');
});

test('ordena inclusive perfis com nomes repetidos sem alterar o cadastro original', () => {
  const profiles = [{ name: 'BASIC' }, { name: 'FLEX' }, { name: 'BASIC' }];
  const original = profiles.map((profile) => profile.name).join(',');
  const entries = QuotationBuilderCore.orderProfileEntries(profiles, []);
  assertEquals(new Set(entries.map((entry) => entry.key)).size, 3, 'Cada ocorrência deve possuir uma chave própria.');
  const reordered = QuotationBuilderCore.orderProfileEntries(profiles, [entries[2].key, entries[1].key, entries[0].key]);
  assertEquals(reordered.map((entry) => entry.originalIndex).join(','), '2,1,0', 'A preferência salva deve definir a exibição.');
  assertEquals(profiles.map((profile) => profile.name).join(','), original, 'O cadastro tarifário não pode ser modificado.');
});

const sabreReference=`1 AA 930V 01APR 4 GRUMIA*SS1 2125 0500 02APR 5 /DCAA /E
2 AA 460V 02APR 5 MIALAX*SS1 0700 1009 /DCAA /E
3 AA 901V 20APR 2 LAXDFW*SS1 1520 2028 /DCAA /E
4 AA 963V 20APR 2 DFWGRU*SS1 2110 0900 21APR 3 /DCAA /E
WP
01APR DATA DE PARTIDA-----ÚLTIMO DIA PARA COMPRA 19DEC/23:59
1- USD1170.00 BRL6770.55 BRL537.83 XT BRL7308.38 ADT
TOTAL:BRL7308.38
ADT-1
VNN5NHM1
RATE USED 1USD-5.7868BRL
NONREF/RESTRICTIONS APPLY
VALIDATING CARRIER - AA
BRANDED FARE /MAIN CABIN-MAIN/MAIN CABIN-MAIN`;

test('interpreta ida, volta, conexões e chegadas no dia seguinte do Sabre',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation(sabreReference);
  assertEquals(parsed.flights.length,4,'Deve interpretar os quatro voos.');
  assertEquals(parsed.blocks.find(block=>block.key==='organized:outbound').content.includes('Conexão em Miami: 2h'),true,'Deve calcular conexão de duas horas em Miami.');
  assertEquals(parsed.blocks.find(block=>block.key==='organized:inbound').content.includes('Conexão em Dallas: 42 min'),true,'Deve calcular conexão de 42 minutos em Dallas.');
  assert(parsed.flights[0].nextDay&&parsed.flights[3].nextDay,'Deve marcar as duas chegadas no dia seguinte.');
  assert(parsed.blocks.some(block=>block.title.startsWith('IDA —'))&&parsed.blocks.some(block=>block.title.startsWith('VOLTA —')),'Deve criar blocos separados de ida e volta com a rota no título.');
  const outbound=parsed.blocks.find(block=>block.title.startsWith('IDA —'));
  assert(outbound.content.includes('01 abr. • AA 930 • Classe V | GRU 21h25 → MIA 05h00 (+1) | Duração: 7h35'),'Cada voo deve ocupar uma linha compacta, sem perder duração ou indicação de dia seguinte.');
  assert(outbound.content.includes('Conexão em Miami: 2h'),'A conexão deve permanecer em linha própria e compacta.');
});

test('reconhece automaticamente a companhia pelo texto bruto do GDS',()=>{
  assertEquals(QuotationBuilderCore.detectAirlineCode('1 QR 780V 08FEB 1 GRUDOH*SS3 2025 1555 09FEB 2 /DCQR /E'),'QR','Deve reconhecer QR pelo segmento aéreo.');
  assertEquals(QuotationBuilderCore.detectAirlineCode('1 AA 100V 08FEB 1 GRUMIA*SS1 1000 1800 /DCAA /E\nVALIDATING CARRIER - QR'),'QR','Validating carrier deve prevalecer em itinerários compartilhados.');
  assertEquals(QuotationBuilderCore.detectAirlineCode('texto sem segmento'),'','Texto sem companhia reconhecível não deve alterar a seleção.');
});

test('calcula RAV individual sem aplicar percentual às taxas',()=>{
  const values=QuotationBuilderCore.parsePassengerValues(`${sabreReference}\nBRL1000.00 BRL100.00 CHD\nBRL500.00 BRL50.00 INF`);
  assertEquals(values.map(value=>value.type).join(','),'ADT,CHD,INF','Deve separar ADT, CHD e INF.');
  assertEquals(values[0].originalCurrency,'USD','Deve preservar a moeda original da tarifa.');
  assertEquals(values[0].originalFare,1170,'Deve preservar o valor original da tarifa.');
  assertEquals(values[0].rav,473.94,'A RAV deve ser 7% da tarifa ADT, arredondada individualmente.');
  assertEquals(values[0].total,7782.32,'O total deve somar tarifa, taxas e RAV.');
  assertEquals(values[1].rav,70,'A RAV CHD deve usar somente a tarifa.');
  assertEquals(values[1].total,1170,'As taxas não podem entrar na base da RAV.');
  assertEquals(QuotationBuilderCore.roundMoney(10.005),10.01,'O arredondamento monetário deve manter duas casas.');
});

test('interpreta tabela Sabre com ADT, CNN e INF e normaliza CNN para CHD',()=>{
  const source=`USD2271.00      BRL13141.82     2580.82XT        BRL15722.64ADT
USD1703.00      BRL9854.92      2580.82XT        BRL12435.74CNN
USD341.00       BRL1973.29      486.06XT          BRL2459.35INF`;
  const values=QuotationBuilderCore.parsePassengerValues(source);
  assertEquals(values.map(value=>value.type).join(','),'ADT,CHD,INF','CNN deve ser apresentado como CHD.');
  assertEquals(values[0].fare,13141.82,'Deve ler o equivalente da tarifa em reais.');
  assertEquals(values[0].taxes,2580.82,'Deve ler taxas XT mesmo sem prefixo BRL.');
  const parsed=QuotationBuilderCore.parseSabreQuotation(source);
  for(const type of ['ADT','CHD','INF']){
    const block=parsed.blocks.find(item=>item.key===`organized:values:${type}`);
    assert(block?.title===`Tarifa por ${type}`,`Deve criar um bloco individual para ${type}.`);
    assert(block.content.includes('Tarifa:')&&block.content.includes('Total para o cliente:'),`O bloco ${type} deve conter seus valores completos.`);
  }
});

test('exibe tarifa na moeda original e em reais na mesma linha',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation(sabreReference);
  const valuesBlock=parsed.blocks.find(block=>block.key==='organized:values:ADT');
  assert(valuesBlock.content.includes('Tarifa: USD 1.170,00 / R$\u00a06.770,55'),'Tarifa deve mostrar moeda original e reais no formato compacto.');
});

test('mantém cada voo completo em uma única linha no e-mail',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation(sabreReference);
  const html=QuotationBuilderCore.buildQuotationEmailHtml(parsed);
  const plain=QuotationBuilderCore.buildQuotationPlainText(parsed);
  assert(plain.includes('01 abr. • AA 930 • Classe V | GRU 21h25 → MIA 05h00 (+1) | Duração: 7h35'),'Texto simples deve manter todos os dados do voo em uma linha.');
  assert(html.includes('<span style="white-space:nowrap"><strong>01 abr. • AA 930 • Classe V | GRU 21h25 → MIA 05h00 (+1) | Duração: 7h35</strong></span>'),'HTML deve manter o voo completo em uma linha sem quebra.');
});

test('sugere Main Cabin sem incluir o perfil silenciosamente',()=>{
  const company={code:'AA',name:'American Airlines',profiles:[{name:'MAIN — MAIN CABIN',fields:{checked:'1 peça'}}]};
  const suggestion=QuotationBuilderCore.suggestedProfile(company,'MAIN CABIN-MAIN/MAIN CABIN-MAIN');
  assertEquals(suggestion.profile.name,'MAIN — MAIN CABIN','Deve encontrar correspondência única de Main Cabin.');
});

test('preserva texto original, aceita ausência de ano e não cria alerta de ano',()=>{
  const source=` ${sabreReference}\n<script>alert(1)</script> `,parsed=QuotationBuilderCore.parseSabreQuotation(source);
  assertEquals(parsed.original,source,'O original deve permanecer byte a byte como recebido.');
  assert(!parsed.warnings.some(item=>/ano/i.test(item)),'Não deve solicitar confirmação do ano.');
  assertEquals(parsed.flights[0].departureDate.token,'01APR','A data sem ano deve ser aceita.');
});

test('não inventa bagagem e trata entrada inválida',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation('TEXTO INCOMPLETO');
  assertEquals(parsed.flights.length,0,'Texto inválido não deve criar voos.');
  assert(parsed.warnings.some(item=>item.startsWith('Bagagem não informada')),'Ausência de bagagem deve gerar somente aviso interno.');
  assert(!QuotationBuilderCore.composeOrganized(parsed.blocks).includes('Bagagem não informada'),'Aviso interno não deve entrar na cópia final.');
});

test('gera texto simples e HTML seguro sem controles',()=>{
  const blocks=[{title:'Ida <script>',content:'GRU → MIA\n<img src=x onerror=alert(1)>',included:true},{title:'Removido',content:'NÃO COPIAR',included:false}];
  const quotation={blocks,extras:[],flights:[]},text=QuotationBuilderCore.buildQuotationPlainText(quotation),html=QuotationBuilderCore.buildQuotationEmailHtml(quotation);
  assert(text.includes('GRU → MIA')&&!text.includes('NÃO COPIAR'),'Texto simples deve respeitar inclusão e quebras.');
  assert(html.includes('Ida')&&html.includes('GRU → MIA'),'HTML deve preservar somente o conteúdo textual confiável.');
  assert(!html.includes('<script>')&&!html.includes('<img')&&!html.includes('onerror'),'HTML não pode criar elementos executáveis a partir do conteúdo colado.');
  assert(!/button|textarea|checkbox/i.test(html),'A cópia não deve conter controles de edição.');
  assert(html.includes('font-family:Arial'),'O HTML para e-mail deve usar estrutura inline legível em Outlook e Gmail.');
});

test('saídas de cópia não contêm Markdown ou barras finais',()=>{
  const quotation={blocks:[{title:'Ida — São Paulo para Dubai',content:'08 fev. • QR 774 · Classe V\nSão Paulo (GRU) 01h10 → DOH (DOH) 20h40\nConexão em Doha: 4h50\n09 fev. • QR 1002 · Classe V\nDOH (DOH) 01h30 → DXB (DXB) 03h50',included:true}],flights:[]};
  const text=QuotationBuilderCore.buildQuotationPlainText(quotation),html=QuotationBuilderCore.buildQuotationEmailHtml(quotation);
  for(const output of [text,html]){assert(!output.includes('###'),'Não pode copiar títulos Markdown.');assert(!/(^|\n)---($|\n)/.test(output),'Não pode copiar separadores Markdown.');assert(!/\\(?:<br>|\n|$)/.test(output),'Não pode copiar barras invertidas ao final das linhas.')}
  assert(!text.includes('**')&&!/<[^>]+>/.test(text),'Texto simples não pode conter Markdown nem HTML.');
  assert(html.includes('Ida')&&html.includes('08 fev. • QR 774 · Classe V'),'O HTML deve conter títulos e valores corretos.');
  assert(html.includes('<br>'),'O HTML deve preservar quebras de linha ao colar.');
  assert(html.includes('Doha (DOH)')&&html.includes('Dubai (DXB)'),'O HTML deve normalizar aeroportos conhecidos.');
  assert(!html.includes('DOH (DOH)')&&!html.includes('DXB (DXB)'),'O HTML não pode duplicar códigos como nomes.');
});

test('geradores rejeitam Markdown na origem em vez de tentar limpá-lo',()=>{
  const contaminated={blocks:[{title:'**Ida**',content:'### Trecho\\',included:true}],flights:[]};
  for(const generator of [QuotationBuilderCore.buildQuotationPlainText,QuotationBuilderCore.buildQuotationEmailHtml]){
    let rejected=false;try{generator(contaminated)}catch(error){rejected=/Markdown inválida/.test(error.message)}
    assert(rejected,'Dados estruturados com Markdown devem ser rejeitados antes da gravação no clipboard.');
  }
});

test('bagagem técnica só é copiada quando corresponde à rota',()=>{
  const flights=QuotationBuilderCore.parseSabreQuotation(sabreReference).flights;
  const mismatched={blocks:[{title:'Bagagem',content:'BAG ALLOWANCE -POADXB-02P/QR/EACH PIECE UP TO 50 POUNDS/23',included:true}],flights};
  assertEquals(QuotationBuilderCore.buildQuotationPlainText(mismatched),'','Bagagem de rota divergente não pode ser enviada ao cliente.');
  const matching={blocks:[{title:'Bagagem',content:'BAG ALLOWANCE -GRULAX-02P/AA/EACH PIECE UP TO 50 POUNDS/23',included:true}],flights};
  assert(QuotationBuilderCore.buildQuotationPlainText(matching).includes('2 peças de até 23 kg por passageiro.'),'Bagagem reconhecida e associada à rota deve ser traduzida.');
});

test('fallback da cópia formatada grava automaticamente texto simples',async()=>{
  const writes=[],clipboard={writeText:async value=>writes.push(value)};
  const quotation={blocks:[{title:'Ida',content:'São Paulo (GRU) → Doha (DOH)',included:true}],flights:[]};
  const result=await QuotationBuilderCore.writeQuotationClipboard(clipboard,null,null,quotation);
  assertEquals(result.format,'plain','Sem ClipboardItem deve usar fallback de texto simples.');
  assertEquals(writes.length,1,'Fallback deve gravar uma vez no clipboard.');
  assert(writes[0].includes('IDA')&&!writes[0].includes('<'),'Fallback deve copiar texto puro.');
});

test('cópia para e-mail usa somente HTML no ClipboardItem real',async()=>{
  class FakeBlob{constructor(parts,options){this.value=parts.join('');this.type=options.type}}
  class FakeClipboardItem{constructor(items){this.items=items}}
  const writes=[],clipboard={write:async items=>writes.push(items),writeText:async()=>{throw new Error('fallback não esperado')}};
  const quotation={blocks:[{title:'Ida',content:'08 fev. • QR 774 · Classe V\nSão Paulo (GRU) → Doha (DOH)',included:true}],flights:[]};
  const result=await QuotationBuilderCore.writeQuotationClipboard(clipboard,FakeClipboardItem,FakeBlob,quotation);
  assertEquals(result.format,'html','Clipboard com suporte deve receber HTML real.');
  assertEquals(writes.length,1,'Deve executar navigator.clipboard.write uma vez.');
  const item=writes[0][0];assert(item.items['text/html']&&!item.items['text/plain'],'ClipboardItem do e-mail deve ser montado exclusivamente pelo gerador HTML.');
  assert(item.items['text/html'].value.includes('<strong>08 fev.'),'A representação HTML deve manter formatação sem Markdown.');
  assertEquals(result.mimeTypes.join(','),'text/html','Deve registrar o MIME efetivamente gravado.');
});

test('bloqueia HTML contaminado antes de acessar o clipboard',async()=>{
  let accessed=false;
  const clipboard={write:async()=>{accessed=true},writeText:async()=>{accessed=true}};
  const contaminated={blocks:[{title:'Ida',content:'Trecho \\\\',included:true}],flights:[]};
  let rejected=false;try{await QuotationBuilderCore.writeQuotationClipboard(clipboard,class{},class{},contaminated)}catch(error){rejected=/Markdown indevido|Markdown inválida/.test(error.message)}
  assert(rejected&&!accessed,'Conteúdo inválido deve ser interrompido antes da gravação no clipboard.');
});

test('composição não duplica extras e preserva edições manuais',()=>{
  const edited=[{key:'organized:outbound',title:'Ida',content:'EDIÇÃO MANUAL',included:true}];
  const extras=[{key:'profile:AA:MAIN',title:'Perfil',content:'PERFIL MAIN',included:true}];
  const first=QuotationBuilderCore.composeOrganized(edited,extras),second=QuotationBuilderCore.composeOrganized(edited,extras);
  assertEquals(first,second,'Re-renderizar não deve apagar ou duplicar conteúdo.');
  assertEquals((first.match(/PERFIL MAIN/g)||[]).length,1,'Perfil não deve ser duplicado.');
  assert(first.startsWith('EDIÇÃO MANUAL'),'A edição manual deve ser preservada.');
});

let passed=0;
for(const {name,operation} of tests){await operation();passed++;console.log(`OK  ${name}`)}
console.log(`${passed} testes da ferramenta Cotação aprovados.`);
