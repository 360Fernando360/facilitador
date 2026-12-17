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
  assert(js.includes("['Sabre','Amadeus'].includes(elements.gds.value)"),'O botão Organizar deve aceitar Sabre e Amadeus.');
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

const sabreMultiCity=`1 LA8072L 01APR 4 GRUMXP SS1 1750 1015 02APR 5 /DCLA /E
OPERATED BY LATAM AIRLINES BRASIL
2 IB 674O 06APR 2 MXPMAD SS1 1425 1650 /DCIB /E
3 LH1113H 10APR 6 MADFRA SS1 1250 1525 /DCLH /E
4 LA8071L 15APR 4 FRAGRU SS1 2130 0435 16APR 5 /DCLA /E
01APR DATA DE PARTIDA-----ÚLTIMO DIA PARA COMPRA 20DEC/10:00
1- USD1612.00 BRL9299.78 BRL1716.00 XT BRL11015.78 ADT
XT 68.61 BR 650.98 DU 66.85 IT 22.14 VT 40.42 HB 10.75 MJ 92.29 JD 25.49 QV 3.91 OG 67.79 DE 297.16 RA 369.61 OY
TOTAL:BRL11015.78
RATE USED 1USD-5.7691BRL
VALIDATING CARRIER - JJ PER GSA AGREEMENT WITH LA
BRANDED FARE /STANDARD-KM/STANDARD-KM`;

const sabreMultiCityAsia=`1 AF 453S 01JUN 2 GRUCDG SS1 1440 0705 02JUN 3 /DCAF /E
2 AF 202S 05JUN 6 CDGPEK SS1 2250 1555 06JUN 7 /DCAF /E
3 KL 898A 15JUN 2 PEKAMS SS1 1055 1720 /DCKL /E
4 KL 791A 18JUN 5 AMSGRU SS1 1300 1950 /DCKL /E
01JUN DATA DE PARTIDA-----ÚLTIMO DIA PARA COMPRA 18MAY/23:59
1- USD3133.00 BRL18074.59 BRL2102.54 XT BRL20177.13 ADT
TOTAL:BRL20177.13
RATE USED 1USD-5.7691BRL
PRIVATE FARE APPLIED - CHECK RULES FOR CORRECT TICKETING
VALIDATING CARRIER - AF
OTHER TKTG CARRIER/S- KL - REPRICE REQD
BRANDED FARE /PREMIUM LIGHT-PREMLIGHTB/PREMIUM LIGHT-PREMLIGHTB`;

const amadeusReference=`1  AZ 675 S 20APR 2*GRUFCO DK1  1415 0650  21APR  E  0 339 M
    SEE RTSVC
 2  AZ 572 S 21APR 3*FCOZRH DK1  0830 1005  21APR  E  0 223 R
 3  AZ 573 M 01MAY 6*ZRHFCO DK1  1905 2035  01MAY  E  0 223 R
 4  AZ 674 M 01MAY 6*FCOGRU DK1  2200 0520  02MAY  E  0 339 M
LAST TKT DTE 20DEC26/09:06 LT in POS - SEE ADV PURCHASE
USD  1515.00      20APR27SAO AZ X/ROM AZ ZRH485.10AZ X/ROM
BRL  8740.18      AZ SAO1029.80NUC1514.90END ROE1.00
BRL    57.69-YQ   XT BRL 68.61-BR BRL 96.39-HB BRL 98.20-IT
BRL   126.92-YR   BRL 15.54-MJ BRL 21.14-VT BRL 202.74-CH
BRL   502.62-XT
BRL  9427.41
RATE USED 1USD=5.7691BRL`;

const amadeusMultiCity=`1  AZ 675 V 20APR 2 GRUFCO DK1  1415 0650  21APR  E  0 339 M
 2  AZ2044 V 25APR 7 FCOLIN DK1  1400 1510  25APR  E  0 223 R
 3  AZ2055 V 30APR 5*LINFCO DK1  0730 0840  30APR  E  0 223 R
 4  AZ 678 V 30APR 5*FCOGRU DK1  0940 1700  30APR  E  0 330 M
LAST TKT DTE 20DEC26/09:17 LT in POS - SEE ADV PURCHASE
USD  1387.00      20APR27SAO AZ ROM AZ MIL618.30AZ X/ROM AZ
BRL  8001.74      SAO618.30 1S150.00NUC1386.60END ROE1.00
BRL   510.31-XT
BRL  8696.66
RATE USED 1USD=5.7691BRL`;

const amadeusPassengerTable=`3  BA 246 S 15APR 4 GRULHR DK2  1440 0555  16APR  E  0 351 M
 4  BA 304 S 20APR 2 LHRCDG DK2  1115 1335  20APR  E  0 32N G
 5  BA 309 Q 30APR 5*CDGLHR DK2  2025 2040  30APR  E  0 32N G
 6  BA 247 Q 30APR 5*LHRGRU DK2  2215 0600  01MAY  E  0 351
  PASSENGER         PTC    NP  FARE<BRL> TAX/FEE   PER PSGR
01 SANTOS/FERNA*     ADT     1    6588.31 1279.19    7867.50
02 SANTOS/FLAVI*     CH      1    4984.50 1164.10    6148.60
03 SANTOS/KAUAN      IN      1     640.37  611.58    1251.95
                  TOTALS    3   12213.18 3054.87   15268.05`;

const amadeusFareBlocks=`3  BA 246 S 15APR 4 GRULHR DK2  1440 0555  16APR  E  0 351 M
 4  BA 304 S 20APR 2 LHRCDG DK2  1115 1335  20APR  E  0 32N G
 5  BA 309 Q 30APR 5*CDGLHR DK2  2025 2040  30APR  E  0 32N G
 6  BA 247 Q 30APR 5*LHRGRU DK2  2215 0600  01MAY  E  0 351 M
LON BA 246 S S 15APR 1440 SDL0NQM7W/BRSA 15APR15APR 1P
USD 1142.00 15APR27SAO BA LON BA PAR
BRL 6588.31 NUC1142.13END
BRL 1054.82-XT
BRL 7867.50
LON BA 246 S S 15APR 1440 SDL0NQM7W/CH 15APR15APR 1P
USD 864.00 15APR27SAO BA LON BA PAR
BRL 4984.50 NUC863.59END
BRL 939.73-XT
BRL 6148.60
LON BA 246 S S 15APR 1440 SDL0NQM7W/IN 15APR15APR 1P
USD 111.00 15APR27SAO BA LON BA PAR
BRL 640.37 NUC111.41END
BRL 1251.95`;

const amadeusCollapsedMultiCity=`1  AZ 675 Q 01MAR 1 GRUFCO DK1  1545 0705  02MAR  E  0 339 M
2  AZ 572 Q 06MAR 6 FCOZRH DK1  0830 1005  06MAR  E  0 220 R
3  LH1199 Q 09MAR 2*ZRHFRA DK1  0700 0800  09MAR  E  0 320 R
4  LH 506 Q 15MAR 1*FRAGRU DK1  2155 0600  16MAR  E  0 74H RM
01 P1 ITINERARY REBOOKED LAST TKT DTE 20DEC26/10:13 LT in POS - SEE ADV PURCHASE AL FLGT BK T DATE TIME FARE BASIS NVB NVA BG SAO ROM AZ 675 V *V 01MAR 1545 VL0XJYNC 01MAR01MAR 1P ZRH AZ 572 V *V 06MAR 0830 VL0XJYNC 06MAR06MAR 1P FRA LH 1199 V *V 09MAR 0700 VX0XJYNC 09MAR09MAR 1P SAO LH 506 V *V 15MAR 2155 VX0XJYNC 15MAR15MAR 1P USD 1870.00 01MAR27SAO AZ ROM AZ ZRH659.00LH FRA LH BRL 10788.21 SAO911.00 2S300.00NUC1870.00END ROE1.00 BRL 126.92-YR XT BRL 68.61-BR BRL 14.30-EX BRL 46.64-HB BRL 86.53-YQ BRL 115.92-IT BRL 7.77-MJ BRL 21.14-VT BRL BRL 1211.68-XT 202.74-CH BRL 67.79-DE BRL 369.61-OY BRL BRL 12213.34 297.16-RA RATE USED 1USD=5.7691BRL`;

test('interpreta ida, volta, conexões e chegadas no dia seguinte do Sabre',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation(sabreReference);
  assertEquals(parsed.flights.length,4,'Deve interpretar os quatro voos.');
  assertEquals(parsed.blocks.find(block=>block.key==='organized:journey:1').content.includes('Conexão em Miami: 2h'),true,'Deve calcular conexão de duas horas em Miami.');
  assertEquals(parsed.blocks.find(block=>block.key==='organized:journey:2').content.includes('Conexão em Dallas: 42 min'),true,'Deve calcular conexão de 42 minutos em Dallas.');
  assert(parsed.flights[0].nextDay&&parsed.flights[3].nextDay,'Deve marcar as duas chegadas no dia seguinte.');
  assert(Number.isInteger(parsed.flights[0].travelYear),'O Sabre deve atribuir o ano usado no cálculo de fusos e horário de verão.');
  assert(parsed.blocks.some(block=>block.title.startsWith('IDA —'))&&parsed.blocks.some(block=>block.title.startsWith('VOLTA —')),'Deve criar blocos separados de ida e volta com a rota no título.');
  const outbound=parsed.blocks.find(block=>block.title.startsWith('IDA —'));
  assert(outbound.content.includes('01 abr. • AA 930 • Classe V | GRU 21h25 → MIA 05h00 (+1) | Duração: 8h35'),'Cada voo deve ocupar uma linha compacta, sem perder duração, fuso ou indicação de dia seguinte.');
  assert(outbound.content.includes('Conexão em Miami: 2h'),'A conexão deve permanecer em linha própria e compacta.');
});

test('reconhece automaticamente a companhia pelo texto bruto do GDS',()=>{
  assertEquals(QuotationBuilderCore.detectAirlineCode('1 QR 780V 08FEB 1 GRUDOH*SS3 2025 1555 09FEB 2 /DCQR /E'),'QR','Deve reconhecer QR pelo segmento aéreo.');
  assertEquals(QuotationBuilderCore.detectAirlineCode('1 AA 100V 08FEB 1 GRUMIA*SS1 1000 1800 /DCAA /E\nVALIDATING CARRIER - QR'),'QR','Validating carrier deve prevalecer em itinerários compartilhados.');
  assertEquals(QuotationBuilderCore.detectAirlineCode('texto sem segmento'),'','Texto sem companhia reconhecível não deve alterar a seleção.');
  assertEquals(QuotationBuilderCore.detectAirlineCode('1 AF 453S 01JUN 2 GRUCDG SS1 1440 0705 02JUN 3 /DCAF /E\n2 KL 791A 18JUN 5 AMSGRU SS1 1300 1950 /DCKL /E'),'AFKLM','AF e KL devem apontar para o cadastro conjunto existente.');
  assertEquals(QuotationBuilderCore.detectAirlineCode('1 LH 506Q 15MAR 1 FRAGRU SS1 2155 0600 16MAR 2 /DCLH /E'),'LHLX','LH deve apontar para o cadastro conjunto Lufthansa / SWISS.');
});

test('organiza Sabre multitrecho e normaliza validating carrier JJ para LA',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation(sabreMultiCity),flightBlocks=parsed.blocks.filter(block=>block.type==='flight');
  assertEquals(parsed.flights.length,4,'Deve ler voos com e sem espaço entre companhia, número e classe.');
  assertEquals(parsed.flights.map(flight=>flight.airline).join(','),'LA,IB,LH,LA','Deve preservar as companhias operadoras dos segmentos.');
  assertEquals(flightBlocks.length,4,'Cada stopover deve formar um trecho independente.');
  assertEquals(flightBlocks.map(block=>block.title).join('|'),'TRECHO 1 — São Paulo → Milão|TRECHO 2 — Milão → Madri|TRECHO 3 — Madri → Frankfurt|TRECHO 4 — Frankfurt → São Paulo','Deve nomear as quatro viagens do multitrecho.');
  assertEquals(QuotationBuilderCore.detectAirlineCode(sabreMultiCity),'LA','JJ deve selecionar o cadastro internacional da LATAM.');
  assertEquals(parsed.values[0].fare,9299.78,'Deve ler a tarifa equivalente em reais.');
  assertEquals(parsed.values[0].taxes,1716,'Deve ler as taxas XT do Sabre.');
  assertEquals(parsed.values[0].du,650.98,'Deve identificar a taxa DU da LATAM.');
  assertEquals(parsed.values[0].rav,0,'A taxa DU da LATAM deve substituir a RAV.');
  assertEquals(parsed.values[0].total,11015.78,'Com DU, o total não deve acrescentar RAV às taxas do GDS.');
  const valuesBlock=parsed.blocks.find(block=>block.key==='organized:values:ADT');
  assert(valuesBlock.content.includes('Taxas: R$ 1.065,02'),'As demais taxas devem ser exibidas sem duplicar a DU.');
  assert(valuesBlock.content.includes('Taxa DU: R$ 650,98'),'A DU deve aparecer no lugar da RAV.');
  assert(!valuesBlock.content.includes('RAV'),'A cotação LATAM com DU não deve cobrar RAV.');
});

test('mantém RAV na LATAM quando não houver taxa DU e ignora DU em outra companhia',()=>{
  const latamWithoutDu=QuotationBuilderCore.parseSabreQuotation(`1 LA8072L 01APR 4 GRUMXP SS1 1750 1015 02APR 5 /DCLA /E
USD100.00 BRL576.91 BRL100.00 XT BRL676.91 ADT`);
  assertEquals(latamWithoutDu.values[0].rav,40.38,'LATAM sem DU deve manter a RAV padrão.');
  const otherAirline=QuotationBuilderCore.parseSabreQuotation(`1 AA 930V 01APR 4 GRUMIA SS1 2125 0500 02APR 5 /DCAA /E
USD100.00 BRL576.91 BRL100.00 XT BRL676.91 ADT
50.00 DU`);
  assertEquals(otherAirline.values[0].rav,40.38,'DU de outra companhia não deve substituir a RAV.');
  assertEquals(otherAirline.values[0].du,undefined,'A regra DU deve ser exclusiva da LATAM.');
});

test('organiza Sabre multitrecho Europa e Ásia com fusos corretos',()=>{
  const parsed=QuotationBuilderCore.parseSabreQuotation(sabreMultiCityAsia),blocks=parsed.blocks.filter(block=>block.type==='flight');
  assertEquals(parsed.flights.map(flight=>flight.airline).join(','),'AF,AF,KL,KL','Deve preservar AF e KL em seus segmentos.');
  assertEquals(blocks.length,4,'Os quatro stopovers devem gerar quatro trechos.');
  assertEquals(blocks.map(block=>block.title).join('|'),'TRECHO 1 — São Paulo → Paris|TRECHO 2 — Paris → Pequim|TRECHO 3 — Pequim → Amsterdã|TRECHO 4 — Amsterdã → São Paulo','Deve nomear todas as cidades do itinerário.');
  assert(blocks[0].content.includes('Duração: 11h25'),'GRU–CDG deve considerar cinco horas de diferença.');
  assert(blocks[1].content.includes('Duração: 11h05'),'CDG–PEK deve considerar os fusos de Paris e Pequim.');
  assert(blocks[2].content.includes('Duração: 12h25'),'PEK–AMS deve considerar seis horas de diferença.');
  assert(blocks[3].content.includes('Duração: 11h50'),'AMS–GRU deve considerar cinco horas de diferença.');
  assertEquals(parsed.values[0].fare,18074.59,'Deve ler a tarifa equivalente em reais.');
  assertEquals(parsed.values[0].taxes,2102.54,'Deve ler o total de taxas do Sabre.');
  assertEquals(QuotationBuilderCore.detectAirlineCode(sabreMultiCityAsia),'AFKLM','Validating carrier AF deve usar o cadastro agrupado Air France / KLM.');
});

test('reconhece e organiza a tela tarifada do Amadeus sem afetar o Sabre',()=>{
  assertEquals(QuotationBuilderCore.detectGds(amadeusReference),'Amadeus','Deve reconhecer automaticamente o formato Amadeus.');
  assertEquals(QuotationBuilderCore.detectAirlineCode(amadeusReference),'AZ','Deve reconhecer a companhia AZ nos segmentos Amadeus.');
  const parsed=QuotationBuilderCore.parseAmadeusQuotation(amadeusReference);
  assertEquals(parsed.flights.length,4,'Deve interpretar os quatro segmentos do Amadeus.');
  assert(parsed.flights[0].nextDay&&parsed.flights[3].nextDay,'Deve reconhecer chegadas no dia seguinte.');
  assert(parsed.blocks.find(block=>block.type==='flight').content.includes('Duração: 11h35'),'A duração GRU–FCO deve considerar a diferença de cinco horas entre os fusos.');
  assertEquals(parsed.values[0].originalFare,1515,'Deve preservar a tarifa original em USD.');
  assertEquals(parsed.values[0].fare,8740.18,'Deve ler o equivalente em reais.');
  assertEquals(parsed.values[0].taxes,687.23,'Deve considerar todas as taxas pela diferença entre total e tarifa.');
  assert(parsed.blocks.some(block=>block.title==='IDA — São Paulo → Zurique'),'Deve apresentar os nomes conhecidos dos aeroportos no título.');
  assert(parsed.blocks.some(block=>block.title==='Tarifa por ADT'),'Deve criar a tarifa individual do adulto.');
  assertEquals(QuotationBuilderCore.parseQuotation(amadeusReference,'Amadeus').flights[0].airline,'AZ','O dispatcher deve usar o parser Amadeus selecionado.');
  assertEquals(QuotationBuilderCore.parseQuotation(sabreReference,'Sabre').flights[0].airline,'AA','O parser Sabre deve continuar funcionando isoladamente.');
});

test('organiza Amadeus multitrecho e aceita companhia colada ao número do voo',()=>{
  const parsed=QuotationBuilderCore.parseAmadeusQuotation(amadeusMultiCity),flightBlocks=parsed.blocks.filter(block=>block.type==='flight');
  assertEquals(parsed.flights.length,4,'Todos os voos, inclusive AZ2044 e AZ2055, devem ser lidos.');
  assertEquals(parsed.flights[1].flight,'2044','Deve aceitar companhia e voo sem espaço.');
  assertEquals(flightBlocks.length,3,'Intervalos longos devem formar três viagens independentes.');
  assertEquals(flightBlocks[0].title,'TRECHO 1 — São Paulo → Roma','Primeiro trecho deve terminar em Roma.');
  assertEquals(flightBlocks[1].title,'TRECHO 2 — Roma → Milão','Segundo trecho deve representar Roma para Milão.');
  assertEquals(flightBlocks[2].title,'TRECHO 3 — Milão → São Paulo','Terceiro trecho deve agrupar a conexão em Roma até São Paulo.');
  assert(flightBlocks[2].content.includes('Conexão em Roma: 1h'),'A escala curta em Roma deve permanecer como conexão do terceiro trecho.');
  assertEquals(parsed.values[0].fare,8001.74,'Deve preservar a tarifa equivalente do multitrecho.');
  assertEquals(parsed.values[0].taxes,694.92,'Deve considerar YQ/YR e demais taxas além do XT.');
});

test('interpreta tabela Amadeus por passageiro somente em BRL',()=>{
  const parsed=QuotationBuilderCore.parseAmadeusQuotation(amadeusPassengerTable),values=parsed.values;
  assertEquals(QuotationBuilderCore.detectAirlineCode(amadeusPassengerTable),'BA','Deve reconhecer a British Airways.');
  assertEquals(parsed.flights.length,4,'Deve preservar os quatro segmentos do novo formato.');
  assertEquals(values.map(value=>value.type).join(','),'ADT,CHD,INF','CH e IN devem ser normalizados.');
  assertEquals(values[0].fare,6588.31,'Deve ler a tarifa BRL do adulto.');
  assertEquals(values[1].taxes,1164.10,'Deve ler as taxas da criança.');
  assertEquals(values[2].gdsTotal,1251.95,'Deve preservar o total informado pelo Amadeus para conferência.');
  assertEquals(values[2].rav,44.83,'A RAV do INF deve usar somente sua tarifa individual.');
  for(const type of ['ADT','CHD','INF'])assert(parsed.blocks.some(block=>block.title===`Tarifa por ${type}`),`Deve criar bloco individual para ${type}.`);
});

test('converte tarifa Amadeus em BRL para USD com a mesma PTAX do facilitador',()=>{
  const ptax=5.7691,parsed=QuotationBuilderCore.parseAmadeusQuotation(amadeusPassengerTable,ptax),values=parsed.values;
  assertEquals(values[0].originalCurrency,'USD','A conversão pela PTAX deve preencher USD.');
  assertEquals(values[0].originalFare,QuotationBuilderCore.roundMoney(6588.31/ptax),'ADT deve usar BRL dividido pela PTAX.');
  assertEquals(values[1].originalFare,QuotationBuilderCore.roundMoney(4984.50/ptax),'CHD deve ser convertido individualmente.');
  assertEquals(values[2].originalFare,QuotationBuilderCore.roundMoney(640.37/ptax),'INF deve ser convertido individualmente.');
  assert(values.every(value=>value.convertedByPtax&&value.ptaxRate===ptax),'Todos os passageiros devem registrar a mesma PTAX.');
  assert(!parsed.warnings.some(warning=>/PTAX USD indisponível/.test(warning)),'Não deve gerar aviso quando a PTAX estiver disponível.');
  assert(parsed.blocks.find(block=>block.title==='Tarifa por ADT').content.includes('USD'),'O bloco final deve apresentar USD e BRL.');
});

test('interpreta blocos tarifários separados do Amadeus para ADT, CHD e INF',()=>{
  const parsed=QuotationBuilderCore.parseAmadeusQuotation(amadeusFareBlocks),values=parsed.values;
  assertEquals(values.map(value=>value.type).join(','),'ADT,CHD,INF','Os sufixos /BRSA, /CH e /IN devem identificar os passageiros.');
  assertEquals(values.map(value=>value.originalFare).join(','),'1142,864,111','Deve preservar o USD fornecido em cada bloco.');
  assertEquals(values.map(value=>value.fare).join(','),'6588.31,4984.5,640.37','Deve preservar a tarifa BRL individual.');
  assertEquals(values.map(value=>value.taxes).join(','),'1279.19,1164.1,611.58','Taxas devem ser total do GDS menos tarifa, incluindo YQ/YR.');
  assertEquals(values.map(value=>value.gdsTotal).join(','),'7867.5,6148.6,1251.95','Deve preservar os totais por passageiro.');
  for(const type of ['ADT','CHD','INF'])assert(parsed.blocks.some(block=>block.title===`Tarifa por ${type}`),`Deve criar tarifa individual para ${type}.`);
});

test('interpreta tarifação Amadeus colada em uma linha e multitrecho com duas companhias',()=>{
  const parsed=QuotationBuilderCore.parseAmadeusQuotation(amadeusCollapsedMultiCity),flights=parsed.flights,flightBlocks=parsed.blocks.filter(block=>block.type==='flight');
  assertEquals(flights.length,4,'Deve ler os quatro voos AZ e LH.');
  assertEquals(flights.map(flight=>flight.airline).join(','),'AZ,AZ,LH,LH','Deve preservar a companhia de cada segmento.');
  assertEquals(flightBlocks.length,4,'Cada parada longa deve gerar um trecho independente.');
  assertEquals(flightBlocks.map(block=>block.title).join('|'),'TRECHO 1 — São Paulo → Roma|TRECHO 2 — Roma → Zurique|TRECHO 3 — Zurique → Frankfurt|TRECHO 4 — Frankfurt → São Paulo','Deve organizar as quatro cidades do multitrecho.');
  assertEquals(parsed.values[0].originalFare,1870,'Deve localizar USD mesmo na linha corrida.');
  assertEquals(parsed.values[0].fare,10788.21,'Deve usar o primeiro BRL como tarifa equivalente.');
  assertEquals(parsed.values[0].gdsTotal,12213.34,'Deve usar o último BRL como total do passageiro.');
  assertEquals(parsed.values[0].taxes,1425.13,'Taxas devem incluir todos os componentes entre tarifa e total.');
  assertEquals(parsed.deadline,'20DEC26/10:13 LT in POS','Prazo deve terminar antes do restante da linha tarifária.');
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
  assert(plain.includes('01 abr. • AA 930 • Classe V | GRU 21h25 → MIA 05h00 (+1) | Duração: 8h35'),'Texto simples deve manter todos os dados do voo em uma linha.');
  assert(html.includes('<span style="white-space:nowrap"><strong>01 abr. • AA 930 • Classe V | GRU 21h25 → MIA 05h00 (+1) | Duração: 8h35</strong></span>'),'HTML deve manter o voo completo em uma linha sem quebra.');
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

test('gera HTML de e-mail compacto sem perder legibilidade',()=>{
  const quotation={blocks:[{title:'Ida',content:'08 fev. • QR 774 • Classe V | GRU 01h10 → DOH 20h40\nConexão em Doha: 4h50',included:true},{title:'Valores por adulto',content:'Tarifa: USD 2.074,00 / R$ 12.001,82',included:true}],flights:[]};
  const html=QuotationBuilderCore.buildQuotationEmailHtml(quotation);
  assert(html.includes('line-height:1.25'),'O corpo do e-mail deve usar entrelinha compacta e legível.');
  assert(html.includes('margin:0 0 4px'),'Cada bloco deve ter margem inferior compacta.');
  assert(html.includes('margin:6px 0'),'O separador entre blocos deve ocupar pouco espaço vertical.');
  assert(!html.includes('margin:12px 0')&&!html.includes('line-height:1.4'),'O gerador não deve recuperar o espaçamento amplo anterior.');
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
