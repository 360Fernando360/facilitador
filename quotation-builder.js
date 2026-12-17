(function createQuotationBuilder(global) {
  'use strict';

  const PROFILE_FIELD_LABELS = Object.freeze({
    seat: 'Assento',
    carryOn: 'Bagagem de mão',
    checked: 'Bagagem despachada',
    change: 'Alteração',
    refund: 'Reembolso',
    noShow: 'No-show',
    openTicket: 'Deixar em aberto',
  });
  const state = {
    client: null,
    organizationId: null,
    userId: null,
    role: null,
    airlineCode: '',
    blocks: [],
    texts: [],
    loadingTexts: false,
    profileOrder: [],
    profileOrderId: null,
    loadingProfileOrder: false,
    savingProfileOrder: false,
    generation: 0,
    editingTextId: null,
    organizedBlocks: [],
    organized: false,
    sourceAtOrganize: '',
    activePreview: 'original',
    suggestedProfileKey: '',
    parsed: null,
  };
  const elements = {};

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function airlines() {
    return Array.isArray(global.INTERNATIONAL_FARES)
      ? global.INTERNATIONAL_FARES
      : typeof INTERNATIONAL_FARES !== 'undefined' ? INTERNATIONAL_FARES : [];
  }

  function profileText(company, profile, options={}) {
    const lines = Object.entries(profile?.fields || {})
      .filter(([key, value]) => PROFILE_FIELD_LABELS[key] && (!options.excludeBaggage||!['carryOn','checked'].includes(key)) && typeof value === 'string' && value.trim())
      .map(([key, value]) => `${PROFILE_FIELD_LABELS[key].toUpperCase()}: ${value}`);
    return [`${company.code} - ${company.name}`, `PERFIL: ${profile.name}`, '', ...lines].join('\n');
  }

  function profileBaggageText(profile){
    const carryOn=String(profile?.fields?.carryOn||'').trim(),checked=String(profile?.fields?.checked||'').trim();
    return [carryOn&&`Bagagem de mão: ${carryOn}`,checked&&`Bagagem despachada: ${checked}`].filter(Boolean).join('\n');
  }

  function composeQuotation(sourceText, blocks) {
    const orderedBlocks = [...(blocks || [])].sort((left, right) => {
      const priority = { text: 0, profile: 1 };
      return (priority[left?.type] ?? 2) - (priority[right?.type] ?? 2);
    });
    let output = '';
    for (const block of orderedBlocks) {
      const content = String(block?.content ?? '');
      if (!content) continue;
      if (output) output += output.endsWith('\n\n') ? '' : output.endsWith('\n') ? '\n' : '\n\n';
      output += content;
    }
    const source = String(sourceText ?? '');
    if (source) {
      if (output) output += output.endsWith('\n\n') ? '' : output.endsWith('\n') ? '\n' : '\n\n';
      output += source;
    }
    return output;
  }

  const MONTHS = Object.freeze({ JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 });
  const MONTH_LABELS = Object.freeze(['jan.','fev.','mar.','abr.','mai.','jun.','jul.','ago.','set.','out.','nov.','dez.']);
  const AIRPORT_NAMES = Object.freeze({ GRU:'São Paulo',CGH:'São Paulo',VCP:'Campinas',MIA:'Miami',LAX:'Los Angeles',DFW:'Dallas',JFK:'Nova York',EWR:'Nova York',ORD:'Chicago',ATL:'Atlanta',LHR:'Londres',CDG:'Paris',PEK:'Pequim',MAD:'Madri',LIS:'Lisboa',FCO:'Roma',LIN:'Milão',MXP:'Milão',ZRH:'Zurique',DOH:'Doha',AMS:'Amsterdã',FRA:'Frankfurt',DXB:'Dubai' });
  const AIRPORT_TIME_ZONES=Object.freeze({GRU:'America/Sao_Paulo',CGH:'America/Sao_Paulo',VCP:'America/Sao_Paulo',MIA:'America/New_York',JFK:'America/New_York',EWR:'America/New_York',LAX:'America/Los_Angeles',DFW:'America/Chicago',ORD:'America/Chicago',ATL:'America/New_York',LHR:'Europe/London',CDG:'Europe/Paris',PEK:'Asia/Shanghai',MAD:'Europe/Madrid',LIS:'Europe/Lisbon',FCO:'Europe/Rome',LIN:'Europe/Rome',MXP:'Europe/Rome',ZRH:'Europe/Zurich',DOH:'Asia/Qatar',DXB:'Asia/Dubai',AMS:'Europe/Amsterdam',FRA:'Europe/Berlin'});
  const DETECTED_AIRLINE_NAMES=Object.freeze({AZ:'ITA Airways'});
  const AIRLINE_CODE_ALIASES=Object.freeze({JJ:'LA',AF:'AFKLM',KL:'AFKLM',LH:'LHLX',LX:'LHLX'});

  function money(value) {
    return Number(value || 0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  }

  function originalMoney(currency,value) {
    return `${currency} ${Number(value || 0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  }

  function roundMoney(value) {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
  }

  function parseSabreDate(token) {
    const match=String(token||'').toUpperCase().match(/^(\d{2})([A-Z]{3})$/);
    if(!match||MONTHS[match[2]]===undefined)return null;
    return {day:Number(match[1]),month:MONTHS[match[2]],token:match[0]};
  }

  function dateOrdinal(date) {
    return date ? Date.UTC(2000,date.month,date.day)/60000 : 0;
  }

  function timeMinutes(value) {
    const digits=String(value||'').padStart(4,'0');
    return Number(digits.slice(0,2))*60+Number(digits.slice(2));
  }

  function durationLabel(minutes) {
    const safe=Math.max(0,Math.round(minutes));
    const hours=Math.floor(safe/60),rest=safe%60;
    if(!hours)return `${rest} min`;
    return rest?`${hours}h ${String(rest).padStart(2,'0')}min`:`${hours}h`;
  }

  function compactDurationLabel(minutes) {
    const safe=Math.max(0,Math.round(minutes)),hours=Math.floor(safe/60),rest=safe%60;
    if(!hours)return `${rest} min`;
    return rest?`${hours}h${String(rest).padStart(2,'0')}`:`${hours}h`;
  }

  function formatClock(value) {
    const digits=String(value||'').padStart(4,'0');
    return `${digits.slice(0,2)}h${digits.slice(2)}`;
  }

  function formatFlightDate(date) {
    return date?`${String(date.day).padStart(2,'0')} ${MONTH_LABELS[date.month]}`:'';
  }

  function airportLabel(code) {
    return `${AIRPORT_NAMES[code]||code} (${code})`;
  }

  function parseSabreFlight(line) {
    const match=String(line).match(/^\s*\d+\s+([A-Z0-9]{2})\s*(\d+)([A-Z])\s+(\d{2}[A-Z]{3})(?:\s+\d)?\s+([A-Z]{3})([A-Z]{3})(?:\*?\s*[A-Z]{2}\d+)?\s+(\d{4})\s+(\d{4})(?:\s+(\d{2}[A-Z]{3}))?/i);
    if(!match)return null;
    const departureDate=parseSabreDate(match[4]),explicitArrival=parseSabreDate(match[9]);
    let arrivalDate=explicitArrival||departureDate;
    if(!explicitArrival&&timeMinutes(match[8])<=timeMinutes(match[7])&&departureDate)arrivalDate={...departureDate,day:departureDate.day+1};
    return {airline:match[1].toUpperCase(),flight:match[2],bookingClass:match[3].toUpperCase(),departureDate,arrivalDate,origin:match[5].toUpperCase(),destination:match[6].toUpperCase(),departureTime:match[7],arrivalTime:match[8],nextDay:Boolean(departureDate&&arrivalDate&&dateOrdinal(arrivalDate)>dateOrdinal(departureDate)),raw:String(line)};
  }

  function parseAmadeusFlight(line){
    const match=String(line).match(/^\s*\d+\s+([A-Z0-9]{2})\s*(\d+)\s+([A-Z])\s+(\d{2}[A-Z]{3})\s+\d+\s*\*?\s*([A-Z]{3})([A-Z]{3})\s+\S+\s+(\d{4})\s+(\d{4})\s+(\d{2}[A-Z]{3})\b/i);
    if(!match)return null;
    const departureDate=parseSabreDate(match[4]),arrivalDate=parseSabreDate(match[9])||departureDate;
    return {airline:match[1].toUpperCase(),flight:match[2],bookingClass:match[3].toUpperCase(),departureDate,arrivalDate,origin:match[5].toUpperCase(),destination:match[6].toUpperCase(),departureTime:match[7],arrivalTime:match[8],nextDay:Boolean(departureDate&&arrivalDate&&dateOrdinal(arrivalDate)>dateOrdinal(departureDate)),raw:String(line)};
  }

  function detectGds(source){
    const lines=String(source||'').split(/\r?\n/);
    if(lines.some(line=>parseAmadeusFlight(line)))return 'Amadeus';
    if(lines.some(line=>parseSabreFlight(line)))return 'Sabre';
    return '';
  }

  function detectAirlineCode(source){
    const text=String(source||''),validating=text.match(/VALIDATING CARRIER\s*-?\s*([A-Z0-9]{2})\b/i)?.[1]?.toUpperCase();
    if(validating)return AIRLINE_CODE_ALIASES[validating]||validating;
    const counts=new Map(),order=[];
    for(const line of text.split(/\r?\n/)){
      const rawCode=(parseAmadeusFlight(line)||parseSabreFlight(line))?.airline,code=AIRLINE_CODE_ALIASES[rawCode]||rawCode;if(!code)continue;
      if(!counts.has(code))order.push(code);
      counts.set(code,(counts.get(code)||0)+1);
    }
    return order.sort((left,right)=>(counts.get(right)-counts.get(left))||(order.indexOf(left)-order.indexOf(right)))[0]||'';
  }

  function connectionMinutes(previous,next) {
    if(!previous||!next||previous.destination!==next.origin)return null;
    return dateOrdinal(next.departureDate)+timeMinutes(next.departureTime)-dateOrdinal(previous.arrivalDate)-timeMinutes(previous.arrivalTime);
  }

  function splitJourneys(flights) {
    if(flights.length<2)return [flights,[]];
    let split=-1,largest=-1;
    for(let index=1;index<flights.length;index++){
      const gap=connectionMinutes(flights[index-1],flights[index]);
      if(gap!==null&&gap>largest){largest=gap;split=index}
    }
    if(split>0&&largest>=8*60)return [flights.slice(0,split),flights.slice(split)];
    const returnIndex=flights.findIndex((flight,index)=>index>0&&flight.destination===flights[0].origin);
    return returnIndex>0?[flights.slice(0,returnIndex),flights.slice(returnIndex)]:[flights,[]];
  }

  function groupJourneys(flights,stopoverMinutes=8*60){
    const groups=[];
    for(const flight of flights){
      const current=groups.at(-1),previous=current?.at(-1),gap=connectionMinutes(previous,flight);
      if(!current||gap===null||gap>=stopoverMinutes)groups.push([flight]);else current.push(flight);
    }
    return groups;
  }

  function inferTravelYear(source,flights){
    const explicit=String(source||'').match(/\b[A-Z]{3}\s+[\d.,]+\s+\d{2}[A-Z]{3}(\d{2})/i)?.[1];
    if(explicit)return 2000+Number(explicit);
    const first=flights?.[0]?.departureDate,current=new Date(),currentYear=current.getUTCFullYear();
    if(!first)return currentYear;
    const departure=Date.UTC(currentYear,first.month,first.day),today=Date.UTC(currentYear,current.getUTCMonth(),current.getUTCDate());
    return departure<today-60*86400000?currentYear+1:currentYear;
  }

  function parsePassengerValues(source) {
    const text=String(source||''),values=[];
    for(const line of text.split(/\r?\n/)){
      const sourceType=(line.match(/(ADT|CHD|CNN|INF)\s*$/i)||line.match(/\b(ADT|CHD|CNN|INF)\b/i))?.[1]?.toUpperCase();
      if(!sourceType)continue;
      const type=sourceType==='CNN'?'CHD':sourceType;
      const original=line.match(/(?:^|\s)([A-Z]{3})\s*([\d.,]+)(?=\s+BRL\s*[\d.,]+)/i);
      const amounts=[...line.matchAll(/BRL\s*([\d.,]+)/gi)].map(match=>Number(match[1].replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.'))).filter(Number.isFinite);
      const taxMatch=line.match(/([\d.,]+)\s*XT\b/i),parsedTax=taxMatch?Number(taxMatch[1].replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.')):amounts[1];
      if(!Number.isFinite(amounts[0])||!Number.isFinite(parsedTax))continue;
      const fare=roundMoney(amounts[0]),taxes=roundMoney(parsedTax),rav=roundMoney(fare*.07),total=roundMoney(fare+taxes+rav);
      const originalFare=original?Number(original[2].replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.')):null;
      values.push({type,fare,taxes,rav,total,originalCurrency:original?.[1]?.toUpperCase()||'',originalFare:Number.isFinite(originalFare)?roundMoney(originalFare):null});
    }
    if(detectAirlineCode(text)==='LA'){
      const duAmounts=[...text.matchAll(/(?:\bBRL\s*)?([\d.,]+)\s*-?\s*DU\b/gi)].map(match=>Number(match[1].replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.'))).filter(Number.isFinite);
      if(values.length===1||duAmounts.length>=values.length)values.forEach((value,index)=>{
        const du=roundMoney(duAmounts[index]);
        if(!Number.isFinite(du)||du<=0||du>value.taxes)return;
        value.du=du;
        value.rav=0;
        value.total=roundMoney(value.fare+value.taxes);
      });
    }
    return values;
  }

  function parseAmadeusPassengerValues(source,ptaxRate=0){
    const text=String(source||''),lines=text.split(/\r?\n/),number=value=>Number(String(value).replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.'));
    const passengerTable=lines.map(line=>line.match(/^\s*\d+\s+.+?\s+(ADT|CHD?|CNN|INF?|IN)\s+(\d+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s*$/i)).filter(Boolean);
    if(passengerTable.length)return passengerTable.map(match=>{
      const sourceType=match[1].toUpperCase(),type=['CH','CHD','CNN'].includes(sourceType)?'CHD':['IN','INF'].includes(sourceType)?'INF':'ADT';
      const fare=roundMoney(number(match[3])),taxes=roundMoney(number(match[4])),rav=roundMoney(fare*.07),total=roundMoney(fare+taxes+rav);
      const converted=Number.isFinite(Number(ptaxRate))&&Number(ptaxRate)>0;
      return {type,quantity:Number(match[2]),fare,taxes,rav,total,originalCurrency:converted?'USD':'',originalFare:converted?roundMoney(fare/Number(ptaxRate)):null,gdsTotal:roundMoney(number(match[5])),ptaxRate:converted?Number(ptaxRate):null,convertedByPtax:converted};
    });
    const originals=lines.map((line,index)=>({index,match:line.match(/^\s*(?!BRL\b)([A-Z]{3})\s+([\d.,]+)/i)})).filter(item=>item.match);
    if(!originals.length){
      const currencies=[...text.matchAll(/\b(?!BRL\b)([A-Z]{3})\s+([\d.,]+)\b/gi)].filter(match=>['USD','EUR','GBP','CAD','CHF','AUD'].includes(match[1].toUpperCase()));
      return currencies.map((currency,index)=>{
        const section=text.slice(currency.index,currencies[index+1]?.index??text.length),brl=[...section.matchAll(/\bBRL\s+([\d.,]+)\b/gi)].map(match=>number(match[1])).filter(Number.isFinite);
        const fare=brl[0],gdsTotal=brl.at(-1),taxes=roundMoney(gdsTotal-fare),originalFare=number(currency[2]);
        if(!Number.isFinite(fare)||!Number.isFinite(gdsTotal)||taxes<0)return null;
        const prefix=text.slice(index?currencies[index-1].index:0,currency.index),basis=[...prefix.matchAll(/\/(CH|CHD|CNN|IN|INF|ADT|BRSA)\b/gi)].at(-1)?.[1]?.toUpperCase()||'ADT',type=['CH','CHD','CNN'].includes(basis)?'CHD':['IN','INF'].includes(basis)?'INF':'ADT',rav=roundMoney(fare*.07);
        return {type,fare:roundMoney(fare),taxes,rav,total:roundMoney(fare+taxes+rav),originalCurrency:currency[1].toUpperCase(),originalFare:roundMoney(originalFare),gdsTotal:roundMoney(gdsTotal)};
      }).filter(Boolean);
    }
    return originals.map((item,position)=>{
      const previous=position?originals[position-1].index+1:0,next=originals[position+1]?.index??lines.length;
      const prefix=lines.slice(previous,item.index),after=lines.slice(item.index+1,next),basis=[...prefix].reverse().map(line=>line.match(/\/(CH|CHD|CNN|IN|INF|ADT|BRSA)\b/i)?.[1]?.toUpperCase()).find(Boolean)||'ADT';
      const type=['CH','CHD','CNN'].includes(basis)?'CHD':['IN','INF'].includes(basis)?'INF':'ADT';
      const equivalent=after.map(line=>line.match(/^\s*BRL\s+([\d.,]+)/i)).find(Boolean),brlTotals=after.map(line=>line.match(/^\s*BRL\s+([\d.,]+)\s*$/i)).filter(Boolean);
      const fare=number(equivalent?.[1]),gdsTotal=number(brlTotals.at(-1)?.[1]),fallbackTax=number(after.map(line=>line.match(/^\s*BRL\s+([\d.,]+)-XT\b/i)).find(Boolean)?.[1]);
      const taxes=Number.isFinite(gdsTotal)&&Number.isFinite(fare)?roundMoney(gdsTotal-fare):roundMoney(fallbackTax),originalFare=number(item.match[2]);
      if(!Number.isFinite(fare)||!Number.isFinite(taxes))return null;
      const rav=roundMoney(fare*.07),total=roundMoney(fare+taxes+rav);
      return {type,fare:roundMoney(fare),taxes,rav,total,originalCurrency:item.match[1].toUpperCase(),originalFare:roundMoney(originalFare),gdsTotal:Number.isFinite(gdsTotal)?roundMoney(gdsTotal):null};
    }).filter(Boolean);
  }

  function journeyTitle(label,flights){
    if(!flights.length)return label;
    return `${label.toLocaleUpperCase('pt-BR')} — ${AIRPORT_NAMES[flights[0].origin]||flights[0].origin} → ${AIRPORT_NAMES[flights[flights.length-1].destination]||flights[flights.length-1].destination}`;
  }

  function flightDurationMinutes(flight){
    const localDuration=dateOrdinal(flight.arrivalDate)+timeMinutes(flight.arrivalTime)-dateOrdinal(flight.departureDate)-timeMinutes(flight.departureTime);
    const originOffset=airportUtcOffsetMinutes(flight.origin,flight.departureDate,flight.travelYear),destinationOffset=airportUtcOffsetMinutes(flight.destination,flight.arrivalDate,flight.travelYear);
    return localDuration+(originOffset??0)-(destinationOffset??0);
  }

  function airportUtcOffsetMinutes(code,date,year){
    const timeZone=AIRPORT_TIME_ZONES[code];if(!timeZone||!date)return null;
    const parts=new Intl.DateTimeFormat('en-US',{timeZone,timeZoneName:'longOffset',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(Date.UTC(year||new Date().getUTCFullYear(),date.month,date.day,12)));
    const label=parts.find(part=>part.type==='timeZoneName')?.value||'',match=label.match(/GMT([+-])(\d{2}):(\d{2})/);
    if(!match)return label==='GMT'?0:null;
    return (match[1]==='-'?-1:1)*(Number(match[2])*60+Number(match[3]));
  }

  function journeyText(flights) {
    if(!flights.length)return '';
    const lines=[];
    flights.forEach((flight,index)=>{
      if(index){const gap=connectionMinutes(flights[index-1],flight);if(gap!==null&&gap>=0)lines.push(`Conexão em ${AIRPORT_NAMES[flight.origin]||flight.origin}: ${compactDurationLabel(gap)}`)}
      const duration=flightDurationMinutes(flight);
      lines.push(`${formatFlightDate(flight.departureDate)} • ${flight.airline} ${flight.flight} • Classe ${flight.bookingClass} | ${flight.origin} ${formatClock(flight.departureTime)} → ${flight.destination} ${formatClock(flight.arrivalTime)}${flight.nextDay?' (+1)':''}${duration>=0?` | Duração: ${compactDurationLabel(duration)}`:''}`);
    });
    return lines.join('\n');
  }

  function passengerValueText(value) {
    const fare=value.originalCurrency&&value.originalFare!==null?`${originalMoney(value.originalCurrency,value.originalFare)} / ${money(value.fare)}`:money(value.fare);
    if(value.du)return `Tarifa: ${fare}\nTaxas: ${money(roundMoney(value.taxes-value.du))}\nTaxa DU: ${money(value.du)}\nTotal para o cliente: ${money(value.total)}`;
    return `Tarifa: ${fare}\nTaxas: ${money(value.taxes)}\nRAV (7% sobre a tarifa): ${money(value.rav)}\nTotal para o cliente: ${money(value.total)}`;
  }

  function parseSabreQuotation(source) {
    const original=String(source??'');
    const lines=original.split(/\r?\n/),parsedFlights=lines.map(parseSabreFlight).filter(Boolean),travelYear=inferTravelYear(original,parsedFlights),flights=parsedFlights.map(flight=>({...flight,travelYear})),values=parsePassengerValues(original);
    const journeys=groupJourneys(flights);
    const branded=original.match(/BRANDED FARE\s*\/([^\r\n]+)/i)?.[1]?.trim()||'';
    const deadline=original.match(/(?:ÚLTIMO|ULTIMO) DIA PARA COMPRA\s+([^\r\n]+)/i)?.[1]?.trim()||'';
    const restriction=lines.find(line=>/NONREF|REFUND|RESTRICTION|PENALT/i.test(line))?.trim()||'';
    const baggage=lines.filter(line=>/\b(?:BAGGAGE|BAGAGEM|BAG ALLOWANCE|\d+PC)\b/i.test(line)&&!/CARRY ON/i.test(line)).map(line=>line.trim()).join('\n');
    const blocks=[];
    const add=(key,title,content,type='parsed')=>{if(content)blocks.push({key:`organized:${key}`,type,title,content,included:true})};
    journeys.forEach((journey,index)=>{
      const label=journeys.length<=2?(index===0?'Ida':'Volta'):`Trecho ${index+1}`;
      add(`journey:${index+1}`,journeyTitle(label,journey),journeyText(journey),'flight');
    });
    values.forEach(value=>add(`values:${value.type}`,`Tarifa por ${value.type}`,passengerValueText(value),'values'));
    if(baggage)add('baggage','Bagagem',baggage,'baggage');
    else blocks.push({key:'organized:baggage-warning',type:'warning',title:'Bagagem',content:'Bagagem não informada no retorno do Sabre. Inclua pelo perfil tarifário ou confirme antes do envio.',included:false,internal:true});
    const brandedLabel=branded?branded.split('/')[0].replace(/-MAIN$/i,'').toLowerCase().replace(/\b\w/g,letter=>letter.toUpperCase()):'';
    const fareDetails=[brandedLabel&&`${brandedLabel}${flights[0]?.bookingClass?` · Classe ${flights[0].bookingClass}`:''}`,restriction&&(/NONREF/i.test(restriction)?'Não reembolsável · Restrições aplicáveis':restriction),deadline&&`Emitir até ${deadline}`].filter(Boolean).join('\n');
    add('fare','Tarifa',fareDetails,'fare');
    return {original,flights,values,brandedFare:branded,deadline,restriction,baggage,blocks,warnings:[...(!baggage?['Bagagem não informada no retorno do Sabre. Inclua pelo perfil tarifário ou confirme antes do envio.']:[]),...(!flights.length?['Nenhum trecho aéreo foi identificado no texto informado.']:[])]};
  }

  function parseAmadeusQuotation(source,ptaxRate=0){
    const original=String(source??''),lines=original.split(/\r?\n/),parsedFlights=lines.map(parseAmadeusFlight).filter(Boolean),travelYear=inferTravelYear(original,parsedFlights),flights=parsedFlights.map(flight=>({...flight,travelYear})),values=parseAmadeusPassengerValues(original,ptaxRate);
    const journeys=groupJourneys(flights),deadline=original.match(/LAST TKT DTE\s+(\d{2}[A-Z]{3}\d{2}\/\d{2}:\d{2}(?:\s+LT in POS)?)/i)?.[1]?.trim()||'',blocks=[];
    const add=(key,title,content,type='parsed')=>{if(content)blocks.push({key:`organized:${key}`,type,title,content,included:true})};
    journeys.forEach((journey,index)=>{
      const label=journeys.length<=2?(index===0?'Ida':'Volta'):`Trecho ${index+1}`;
      add(`journey:${index+1}`,journeyTitle(label,journey),journeyText(journey),'flight');
    });
    values.forEach(value=>add(`values:${value.type}`,`Tarifa por ${value.type}`,passengerValueText(value),'values'));
    blocks.push({key:'organized:baggage-warning',type:'warning',title:'Bagagem',content:'Preencha a bagagem conforme o perfil tarifário selecionado.',included:false,internal:true});
    if(deadline)add('fare','Tarifa',`Emitir até ${deadline}`,'fare');
    return {original,flights,values,brandedFare:'',deadline,restriction:'',baggage:'',blocks,warnings:[...(!flights.length?['Nenhum trecho aéreo foi identificado no texto informado.']:[]),...(values.some(value=>!value.originalCurrency)?['PTAX USD indisponível. A tarifa foi mantida somente em reais.']:[])]};
  }

  function parseQuotation(source,gds='',ptaxRate=0){
    const selected=gds||detectGds(source);
    return selected==='Amadeus'?parseAmadeusQuotation(source,ptaxRate):parseSabreQuotation(source);
  }

  function composeOrganized(blocks,extras=[]) {
    return [...(blocks||[]).filter(block=>block.included!==false),...(extras||[])].map(block=>String(block.content||'').trim()).filter(Boolean).join('\n\n');
  }

  function escapeHtml(value) {
    return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  }

  const COPY_AIRPORT_NAMES=Object.freeze({GRU:'São Paulo',CGH:'São Paulo',VCP:'Campinas',DOH:'Doha',DXB:'Dubai',MIA:'Miami',LAX:'Los Angeles',DFW:'Dallas',JFK:'Nova York',EWR:'Nova York',LHR:'Londres',CDG:'Paris',MAD:'Madri',LIS:'Lisboa',FCO:'Roma',AMS:'Amsterdã',FRA:'Frankfurt'});

  function normalizeAirportNames(value){
    return String(value||'').replace(/\b([A-Z]{3}) \(\1\)/g,(_match,code)=>COPY_AIRPORT_NAMES[code]?`${COPY_AIRPORT_NAMES[code]} (${code})`:code);
  }

  function structuredCopyField(value){
    const text=normalizeAirportNames(String(value??'').replace(/<[^>]*>/g,'')).trim();
    if(/\*\*|(^|\n)\s*#{1,6}\s|(^|\n)\s*-{3,}\s*($|\n)|\\\s*($|\n)/.test(text))throw new Error('Dados estruturados da cotação contêm formatação Markdown inválida.');
    return text;
  }

  function validatedBaggageBlock(block,flights=[]){
    const content=String(block?.content||''),technical=content.match(/BAG ALLOWANCE\s*-\s*([A-Z]{3})([A-Z]{3})-(\d{2})P\/[A-Z0-9]+\/[^\r\n]*\/(\d{2})\s*$/im);
    if(!technical)return /BAG ALLOWANCE/i.test(content)?null:{...block,title:structuredCopyField(block.title),content:structuredCopyField(content)};
    const outbound=splitJourneys(flights)[0],first=outbound[0],last=outbound[outbound.length-1];
    if(!first||!last||technical[1].toUpperCase()!==first.origin||technical[2].toUpperCase()!==last.destination)return null;
    const pieces=Number(technical[3]),kilograms=Number(technical[4]);
    return {...block,title:'Bagagem despachada',content:`${pieces} ${pieces===1?'peça':'peças'} de até ${kilograms} kg por passageiro.`};
  }

  function copyBlocks(quotation={}){
    const combined=[...(quotation.blocks||[]),...(quotation.extras||[])],result=[];
    for(const block of combined){
      if(block?.included===false||!String(block?.content||'').trim())continue;
      const safe=/bagagem|baggage/i.test(String(block.title||''))?validatedBaggageBlock(block,quotation.flights||[]):{...block,title:structuredCopyField(block.title),content:structuredCopyField(block.content)};
      if(safe?.title&&safe?.content)result.push(safe);
    }
    return result;
  }

  function buildQuotationPlainText(quotation){
    return copyBlocks(quotation).map(block=>`${block.title.toLocaleUpperCase('pt-BR')}\n\n${block.content}`).join('\n\n');
  }

  function htmlLine(line){
    const safe=escapeHtml(line);
    if(/^\d{2}\s+[a-zç.]+\s*•/i.test(line)||/^Total para o cliente:/i.test(line))return `<strong>${safe}</strong>`;
    const connection=line.match(/^(Conexão em [^:]+:)(.*)$/i);if(connection)return `<strong>${escapeHtml(connection[1])}</strong>${escapeHtml(connection[2])}`;
    const fare=line.match(/^Tarifa\s+(.*)$/i);if(fare)return `<strong>Tarifa</strong> ${escapeHtml(fare[1])}`;
    const value=line.match(/^(Tarifa|Taxas|Taxa DU|RAV \([^)]*\)): (.*)$/i);if(value)return `<strong>${escapeHtml(value[1])}:</strong> ${escapeHtml(value[2])}`;
    return safe;
  }

  function emailHtmlLine(line){
    const formatted=htmlLine(line);
    return /^\d{2}\s+[a-zç.]+\s*•/i.test(line)||/\s→\s/.test(line)?`<span style="white-space:nowrap">${formatted}</span>`:formatted;
  }

  function buildQuotationEmailHtml(quotation){
    const sections=copyBlocks(quotation).map(block=>{
      const content=block.content.split('\n').map(emailHtmlLine).join('<br>');
      return `<div style="margin:0 0 4px"><div style="font-size:15px;line-height:1.2;margin:0 0 2px;color:#172033"><strong>${escapeHtml(block.title)}</strong></div><p style="margin:0;font-size:14px;line-height:1.25;color:#172033">${content}</p></div>`;
    });
    return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#172033;line-height:1.25">${sections.join('<div style="border-top:1px solid #d8dee8;margin:6px 0"></div>')}</div>`;
  }

  async function writeQuotationClipboard(clipboard,ClipboardItemType,BlobType,quotation){
    const html=buildQuotationEmailHtml(quotation);
    if(html.includes('**')||html.includes('\\\\')||/\\(?:<br>|\r?\n|$)/.test(html))throw new Error('A saída HTML contém Markdown indevido.');
    if(!clipboard?.write||!ClipboardItemType||!BlobType){
      const text=buildQuotationPlainText(quotation);
      console.info('[Cotação] ClipboardItem indisponível; gravando formatos:', ['text/plain']);
      await clipboard.writeText(text);return {format:'plain',text,html,mimeTypes:['text/plain']};
    }
    try{
      const mimeTypes=['text/html'];
      console.info('[Cotação] ClipboardItem em uso; gravando formatos:',mimeTypes);
      await clipboard.write([new ClipboardItemType({'text/html':new BlobType([html],{type:'text/html'})})]);
      return {format:'html',html,mimeTypes};
    }catch(_error){
      const text=buildQuotationPlainText(quotation);
      console.info('[Cotação] Falha no ClipboardItem; fallback gravando formatos:', ['text/plain']);
      await clipboard.writeText(text);return {format:'plain',text,html,mimeTypes:['text/plain']};
    }
  }

  function canManage() {
    return state.role === 'admin' || state.role === 'manager';
  }

  function operationGeneration() {
    return state.generation;
  }

  function isCurrent(generation) {
    return generation === state.generation && Boolean(state.client && state.organizationId && state.userId);
  }

  function setMessage(message = '', type = '') {
    elements.message.textContent = message;
    elements.message.className = `quote-message ${type}`.trim();
  }

  function currentCompany() {
    return airlines().find((company) => company.code === state.airlineCode) || null;
  }

  function orderProfileEntries(profiles, profileOrder = []) {
    const occurrences = new Map();
    const entries = (profiles || []).map((profile, originalIndex) => {
      const occurrence = (occurrences.get(profile.name) || 0) + 1;
      occurrences.set(profile.name, occurrence);
      return { profile, originalIndex, key: `${encodeURIComponent(profile.name)}:${occurrence}` };
    });
    const positions = new Map(profileOrder.map((key, index) => [key, index]));
    return entries.sort((left, right) => {
      const leftPosition = positions.has(left.key) ? positions.get(left.key) : profileOrder.length + left.originalIndex;
      const rightPosition = positions.has(right.key) ? positions.get(right.key) : profileOrder.length + right.originalIndex;
      return leftPosition - rightPosition;
    });
  }

  function profileEntries(company = currentCompany()) {
    return orderProfileEntries(company?.profiles, state.profileOrder);
  }

  function normalizeMatch(value) {
    return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
  }

  function suggestedProfile(company=currentCompany(),brandedFare=state.parsed?.brandedFare) {
    const branded=normalizeMatch(brandedFare);
    if(!company||!branded)return null;
    const candidates=profileEntries(company).filter(({profile})=>{
      const name=normalizeMatch(profile.name),tokens=name.split(' ').filter(token=>token.length>=4);
      return tokens.length&&tokens.every(token=>branded.includes(token));
    });
    return candidates.length===1?candidates[0]:null;
  }

  function fillAirlineSelect(select, preferredCode) {
    select.replaceChildren();
    airlines().forEach((company) => select.add(new Option(`${company.code} — ${company.name}`, company.code)));
    if (preferredCode && airlines().some((company) => company.code === preferredCode)) select.value = preferredCode;
  }

  function selectedBlockKey(type, id) {
    return `${type}:${state.airlineCode}:${id}`;
  }

  function hasBlock(key) {
    return state.blocks.some((block) => block.key === key);
  }

  function addBlock(block) {
    if (hasBlock(block.key)) return;
    state.blocks.push(Object.freeze({ ...block }));
    state.blocks.sort((left, right) => (left.type === 'text' ? 0 : 1) - (right.type === 'text' ? 0 : 1));
    syncOrganizedBaggageFromProfile();
    renderAvailable();
    renderBlocks();
  }

  function syncOrganizedBaggageFromProfile(){
    if(!state.organized)return;
    const profile=[...state.blocks].reverse().find(block=>block.type==='profile'&&block.included!==false&&block.baggageContent);
    const index=state.organizedBlocks.findIndex(block=>block.type==='baggage'||block.type==='warning'&&/bagagem/i.test(block.title));
    if(profile){
      const baggage={key:'organized:baggage',type:'baggage',title:'Bagagem',content:profile.baggageContent,included:true,profileDerived:true};
      if(index>=0)state.organizedBlocks[index]=baggage;else state.organizedBlocks.push(baggage);
      return;
    }
    if(index>=0&&state.organizedBlocks[index].profileDerived){
      const original=state.parsed?.blocks?.find(block=>block.type==='baggage'||block.type==='warning'&&/bagagem/i.test(block.title));
      if(original)state.organizedBlocks[index]={...original};else state.organizedBlocks.splice(index,1);
    }
  }

  function toggleBlock(index,included){
    const block=state.blocks[index];if(!block)return;
    state.blocks[index]=Object.freeze({...block,included});syncOrganizedBaggageFromProfile();renderBlocks();
  }

  function updateBlock(index, content) {
    const block = state.blocks[index];
    if (!block) return;
    state.blocks[index] = Object.freeze({ ...block, content });
    renderPreview();
  }

  function removeBlock(index) {
    state.blocks.splice(index, 1);
    syncOrganizedBaggageFromProfile();
    renderAvailable();
    renderBlocks();
  }

  function moveBlock(index, offset) {
    const target = index + offset;
    if (target < 0 || target >= state.blocks.length) return;
    [state.blocks[index], state.blocks[target]] = [state.blocks[target], state.blocks[index]];
    renderBlocks();
  }

  function renderProfiles() {
    elements.profiles.replaceChildren();
    const company = currentCompany();
    if (!company?.profiles?.length) {
      elements.profiles.appendChild(element('div', 'quote-empty', 'Nenhum perfil disponível para esta companhia.'));
      return;
    }
    const entries = profileEntries(company);
    entries.forEach(({ profile, originalIndex, key: profileKey }, index) => {
      const key = selectedBlockKey('profile', profileKey);
      const suggested=state.suggestedProfileKey===profileKey;
      const row = element('div', 'quote-option');
      const info = element('div', 'quote-option-info');
      info.append(element('strong', '', profile.name), element('span', '', 'Informações destinadas ao cliente disponíveis no perfil.'));
      const actions = element('div', 'quote-option-actions');
      if (canManage()) {
        const up = element('button', 'quote-icon-button', '↑');
        up.type = 'button'; up.title = 'Subir perfil'; up.disabled = index === 0 || state.loadingProfileOrder || state.savingProfileOrder;
        up.addEventListener('click', () => moveProfile(index, -1));
        const down = element('button', 'quote-icon-button', '↓');
        down.type = 'button'; down.title = 'Descer perfil'; down.disabled = index === entries.length - 1 || state.loadingProfileOrder || state.savingProfileOrder;
        down.addEventListener('click', () => moveProfile(index, 1));
        actions.append(up, down);
      }
      const button = element('button', `btn secondary ${hasBlock(key)?'quote-included':''}`.trim(), hasBlock(key) ? 'Incluído ✓' : suggested ? 'Sugerido · + Incluir' : '+ Incluir perfil');
      button.type = 'button';
      button.disabled = hasBlock(key);
      button.addEventListener('click', () => addBlock({
        key,
        type: 'profile',
        title: profile.name,
        content: profileText(company, profile,{excludeBaggage:true}),
        baggageContent:profileBaggageText(profile),
        sourceIndex: originalIndex,
      }));
      actions.appendChild(button);
      row.append(info, actions);
      elements.profiles.appendChild(row);
    });
  }

  async function loadProfileOrder() {
    if (!state.client || !state.organizationId || !state.airlineCode) return;
    const generation = operationGeneration();
    state.loadingProfileOrder = true;
    renderProfiles();
    const { data, error } = await state.client
      .from('quote_profile_orders')
      .select('id,profile_keys')
      .eq('organization_id', state.organizationId)
      .eq('airline_code', state.airlineCode)
      .maybeSingle();
    if (!isCurrent(generation)) return;
    state.loadingProfileOrder = false;
    if (error) {
      state.profileOrder = [];
      state.profileOrderId = null;
      setMessage('Não foi possível carregar a ordem dos perfis. A ordem original foi mantida.', 'error');
    } else {
      state.profileOrder = Array.isArray(data?.profile_keys) ? data.profile_keys : [];
      state.profileOrderId = data?.id || null;
    }
    renderProfiles();
  }

  async function moveProfile(index, offset) {
    if (!canManage() || state.savingProfileOrder) return;
    const entries = profileEntries();
    const target = index + offset;
    if (target < 0 || target >= entries.length) return;
    const previousOrder = [...state.profileOrder];
    [entries[index], entries[target]] = [entries[target], entries[index]];
    state.profileOrder = entries.map((entry) => entry.key);
    state.savingProfileOrder = true;
    renderProfiles();
    setMessage('Salvando ordem dos perfis...');
    const generation = operationGeneration();
    const payload = { profile_keys: state.profileOrder, updated_by: state.userId };
    const result = state.profileOrderId
      ? await state.client.from('quote_profile_orders').update(payload).eq('id', state.profileOrderId).eq('organization_id', state.organizationId)
      : await state.client.from('quote_profile_orders').insert({
        ...payload,
        organization_id: state.organizationId,
        airline_code: state.airlineCode,
        created_by: state.userId,
      }).select('id').single();
    if (!isCurrent(generation)) return;
    state.savingProfileOrder = false;
    if (result.error) {
      state.profileOrder = previousOrder;
      setMessage('Não foi possível salvar a ordem dos perfis. A alteração foi desfeita.', 'error');
    } else {
      if (!state.profileOrderId) state.profileOrderId = result.data?.id || null;
      setMessage('Ordem dos perfis salva.', 'success');
    }
    renderProfiles();
  }

  function renderComplementaryTexts() {
    elements.texts.replaceChildren();
    if (state.loadingTexts) {
      elements.texts.appendChild(element('div', 'quote-loading', 'Carregando textos da companhia...'));
      return;
    }
    const active = state.texts.filter((item) => item.is_active && item.airline_code === state.airlineCode);
    if (!active.length) {
      elements.texts.appendChild(element('div', 'quote-empty', 'Nenhum texto complementar ativo para esta companhia.'));
      return;
    }
    active.forEach((item) => {
      const key = selectedBlockKey('text', item.id);
      const row = element('div', 'quote-option');
      const info = element('div', 'quote-option-info');
      info.append(element('strong', '', item.title), element('span', '', 'Texto complementar disponível para inclusão na cotação.'));
      const button = element('button', 'btn secondary', hasBlock(key) ? 'Incluído ✓' : '+ Incluir texto');
      button.type = 'button';
      button.disabled = hasBlock(key);
      button.addEventListener('click', () => addBlock({
        key,
        type: 'text',
        title: item.title,
        content: `${item.title.toLocaleUpperCase('pt-BR')}\n${item.content}`,
        sourceId: item.id,
      }));
      row.append(info, button);
      elements.texts.appendChild(row);
    });
  }

  function renderAvailable() {
    renderProfiles();
    renderComplementaryTexts();
  }

  function renderPreview() {
    const source=elements.source.value;
    elements.originalOutput.textContent=source||'Cole o texto original do GDS.';
    elements.originalOutput.classList.toggle('quote-preview-placeholder',!source);
    const output = state.organized ? composeOrganized(state.organizedBlocks,state.blocks) : composeQuotation(source,state.blocks);
    elements.output.textContent = output || 'Cole o texto original do GDS e inclua os blocos desejados.';
    elements.output.classList.toggle('quote-preview-placeholder', !output);
    const included=(state.organized?state.organizedBlocks.filter(block=>block.included!==false).length:0)+state.blocks.filter(block=>block.included!==false).length;
    elements.count.textContent = `${included} ${included === 1 ? 'bloco incluído' : 'blocos incluídos'}`;
    elements.copy.disabled = !output;
    elements.copyEmail.disabled=!output;
    renderWarnings();
  }

  function renderWarnings(){
    elements.warnings.replaceChildren();
    if(!state.parsed)return;
    const profileHasBaggage=state.blocks.some(block=>block.type==='profile'&&block.included!==false&&/BAGAGEM|BAGGAGE/i.test(block.content));
    state.parsed.warnings.filter(warning=>!warning.startsWith('Bagagem não informada')).forEach(warning=>elements.warnings.appendChild(element('div','quote-internal-warning',warning)));
  }

  function updateOrganizedBlock(index,changes){
    if(!state.organizedBlocks[index])return;
    state.organizedBlocks[index]={...state.organizedBlocks[index],...changes};renderPreview();
  }

  function removeOrganizedBlock(index){state.organizedBlocks.splice(index,1);renderBlocks()}
  function moveOrganizedBlock(index,offset){const target=index+offset;if(target<0||target>=state.organizedBlocks.length)return;[state.organizedBlocks[index],state.organizedBlocks[target]]=[state.organizedBlocks[target],state.organizedBlocks[index]];renderBlocks()}

  function blockCard(block,index,organized){
    const card = element('article', `quote-block ${block.type==='warning'?'quote-block-warning':''}`.trim());
    const head = element('div', 'quote-block-head');
    const title = element('div', 'quote-block-title');
    const icon={flight:'✈',values:'▣',fare:'ⓘ',baggage:'▤',warning:'⚠',rules:'ⓘ'}[block.type]||'•';
    title.append(element('span', 'quote-block-icon', icon),element('span', 'quote-block-type', organized?'Organizado':block.type === 'profile' ? 'Perfil' : 'Texto'),document.createTextNode(block.title));
    const actions = element('div', 'quote-block-actions');
    const includeLabel=element('label','quote-include-toggle');
    const include=document.createElement('input');include.type='checkbox';include.checked=block.included!==false;include.setAttribute('aria-label',`Incluir ${block.title} na cópia final`);
    include.addEventListener('change',()=>organized?updateOrganizedBlock(index,{included:include.checked}):toggleBlock(index,include.checked));includeLabel.append(include,document.createTextNode(' Incluir'));
    const up = element('button', 'quote-icon-button', '↑');up.type='button';up.title='Mover para cima';up.disabled=index===0;up.addEventListener('click',()=>organized?moveOrganizedBlock(index,-1):moveBlock(index,-1));
    const down = element('button', 'quote-icon-button', '↓');down.type='button';down.title='Mover para baixo';down.disabled=organized?index===state.organizedBlocks.length-1:index===state.blocks.length-1;down.addEventListener('click',()=>organized?moveOrganizedBlock(index,1):moveBlock(index,1));
    const edit=element('button','quote-icon-button','✎ Editar');edit.type='button';
    const menu=document.createElement('details');menu.className='quote-block-menu';
    const menuButton=document.createElement('summary');menuButton.className='quote-icon-button';menuButton.textContent='⋯';menuButton.setAttribute('aria-label',`Mais ações para ${block.title}`);
    const menuBody=element('div','quote-block-menu-body');
    const remove = element('button', 'quote-menu-remove', 'Remover bloco');remove.type='button';remove.addEventListener('click',()=>organized?removeOrganizedBlock(index):removeBlock(index));
    menuBody.append(includeLabel,remove);menu.append(menuButton,menuBody);
    actions.append(up,down,edit,menu);head.append(title,actions);
    const content=element('pre','quote-block-content',block.content);
    const textarea=document.createElement('textarea');textarea.className='hidden';textarea.value=block.content;textarea.maxLength=12000;textarea.setAttribute('aria-label',`Conteúdo do bloco ${block.title}`);textarea.addEventListener('input',()=>{content.textContent=textarea.value;organized?updateOrganizedBlock(index,{content:textarea.value}):updateBlock(index,textarea.value)});
    edit.addEventListener('click',()=>{const opening=textarea.classList.contains('hidden');textarea.classList.toggle('hidden',!opening);content.classList.toggle('hidden',opening);edit.textContent=opening?'Concluir':'✎ Editar';if(opening)textarea.focus()});
    card.append(head,content,textarea);return card;
  }

  function renderBlocks() {
    elements.blocks.replaceChildren();
    const profileHasBaggage=state.blocks.some(block=>block.type==='profile'&&block.included!==false&&/BAGAGEM|BAGGAGE/i.test(block.content));
    if(state.organized)state.organizedBlocks.forEach((block,index)=>{if(!(block.type==='warning'&&profileHasBaggage))elements.blocks.appendChild(blockCard(block,index,true))});
    state.blocks.forEach((block,index)=>elements.blocks.appendChild(blockCard(block,index,false)));
    renderPreview();
  }

  function setPreviewTab(tab){
    state.activePreview=tab;
    elements.tabOriginal.classList.toggle('active',tab==='original');elements.tabOriginal.setAttribute('aria-selected',String(tab==='original'));
    elements.tabOrganized.classList.toggle('active',tab==='organized');elements.tabOrganized.setAttribute('aria-selected',String(tab==='organized'));
    elements.originalPanel.classList.toggle('hidden',tab!=='original');elements.organizedPanel.classList.toggle('hidden',tab!=='organized');
  }

  function organizeQuotation(){
    const source=elements.source.value;
    if(!source.trim()){setMessage('Cole uma cotação do Sabre antes de organizar.','error');elements.source.focus();return}
    if(!elements.gds.value){elements.gds.value='Sabre'}
    if(!['Sabre','Amadeus'].includes(elements.gds.value)){setMessage('Selecione Sabre ou Amadeus para organizar a cotação.','error');return}
    if(state.organized&&state.sourceAtOrganize!==source&&!global.confirm('Reorganizar substituirá as edições manuais dos blocos organizados. Continuar?'))return;
    try{
      const parsed=parseQuotation(source,elements.gds.value,global.ExchangeRates?.getUsd()?.rateSell||0);state.parsed=parsed;state.organizedBlocks=parsed.blocks.map(block=>({...block}));state.organized=true;state.sourceAtOrganize=source;syncOrganizedBaggageFromProfile();
      const suggestion=suggestedProfile(currentCompany(),parsed.brandedFare);state.suggestedProfileKey=suggestion?.key||'';
      renderAvailable();renderBlocks();setPreviewTab('organized');
      setMessage(parsed.flights.length||parsed.values.length?'Cotação organizada. Revise os blocos antes de copiar.':'Não foi possível identificar uma cotação completa. O texto original foi preservado.',parsed.flights.length||parsed.values.length?'success':'error');
    }catch(_error){
      state.organized=false;state.organizedBlocks=[];state.parsed=null;setPreviewTab('original');
      setMessage('Não foi possível organizar esta cotação. O texto original foi preservado para nova tentativa.','error');
    }
  }

  async function loadTexts() {
    if (!state.client || !state.organizationId || !state.airlineCode) return;
    const generation = operationGeneration();
    state.loadingTexts = true;
    renderComplementaryTexts();
    setMessage('');
    let query = state.client
      .from('quote_complementary_texts')
      .select('id,airline_code,title,content,is_active,created_at,updated_at')
      .eq('organization_id', state.organizationId)
      .eq('airline_code', state.airlineCode)
      .order('title', { ascending: true });
    if (!canManage()) query = query.eq('is_active', true);
    const { data, error } = await query;
    if (!isCurrent(generation)) return;
    state.loadingTexts = false;
    if (error) {
      state.texts = [];
      elements.texts.replaceChildren(element('div', 'quote-error', 'Não foi possível carregar os textos complementares.'));
      setMessage('Falha ao carregar os textos. O conteúdo da cotação foi preservado.', 'error');
      renderManagerList();
      return;
    }
    state.texts = data || [];
    renderComplementaryTexts();
    renderManagerList();
  }

  async function changeAirline(event) {
    const nextCode = event.currentTarget.value;
    if (nextCode === state.airlineCode) return;
    if ((state.blocks.length||state.organizedBlocks.length) && !global.confirm('Trocar a companhia removerá os blocos, perfis e textos já incluídos. Continuar?')) {
      event.currentTarget.value = state.airlineCode;
      return;
    }
    state.generation++;
    state.airlineCode = nextCode;
    state.blocks = [];
    state.organizedBlocks=[];state.organized=false;state.sourceAtOrganize='';state.parsed=null;state.suggestedProfileKey='';
    state.profileOrder = [];
    state.profileOrderId = null;
    state.loadingProfileOrder = false;
    state.savingProfileOrder = false;
    elements.managerAirline.value = nextCode;
    cancelManagerEdit();
    renderBlocks();
    renderAvailable();
    await Promise.all([loadTexts(), loadProfileOrder()]);
  }

  async function handleSourceInput(){
    renderPreview();
    const gds=detectGds(elements.source.value);if(gds)elements.gds.value=gds;
    const detected=detectAirlineCode(elements.source.value);
    if(!detected||detected===state.airlineCode)return;
    [...elements.airline.options].filter(option=>option.textContent.includes('Companhia identificada no GDS')&&option.value!==detected).forEach(option=>option.remove());
    if(![...elements.airline.options].some(option=>option.value===detected))elements.airline.add(new Option(`${detected} — ${DETECTED_AIRLINE_NAMES[detected]||'Companhia identificada no GDS'}`,detected));
    elements.airline.value=detected;
    await changeAirline({currentTarget:elements.airline});
  }

  function currentCopyQuotation(){
    if(state.organized)return {blocks:state.organizedBlocks,extras:state.blocks,flights:state.parsed?.flights||[]};
    return {blocks:[{title:'Cotação',content:composeQuotation(elements.source.value,state.blocks),included:true}],extras:[],flights:[]};
  }

  async function copyQuotation() {
    const text = buildQuotationPlainText(currentCopyQuotation());
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Texto simples copiado.', 'success');
    } catch (_error) {
      setMessage('Não foi possível copiar automaticamente. Selecione a prévia e copie manualmente.', 'error');
    }
  }

  async function copyQuotationEmail(){
    const quotation=currentCopyQuotation();
    try{
      const result=await writeQuotationClipboard(navigator.clipboard,typeof ClipboardItem==='undefined'?null:ClipboardItem,typeof Blob==='undefined'?null:Blob,quotation);
      setMessage(result.format==='html'?'Cotação formatada copiada para e-mail.':'Seu navegador não permitiu a cópia formatada. A cotação foi copiada como texto simples.','success');
    }catch(_error){setMessage('Não foi possível copiar automaticamente.','error')}
  }

  function clearQuotation() {
    const hasContent = Boolean(elements.source.value || state.blocks.length || state.organizedBlocks.length);
    if (hasContent && !global.confirm('Limpar o texto do GDS e todos os blocos incluídos?')) return;
    elements.source.value = '';
    elements.gds.value = '';
    state.blocks = [];
    state.organizedBlocks=[];state.organized=false;state.sourceAtOrganize='';state.parsed=null;state.suggestedProfileKey='';
    renderAvailable();
    renderBlocks();
    setPreviewTab('original');
    setMessage('');
    elements.source.focus();
  }

  function managerPayload() {
    return {
      organization_id: state.organizationId,
      airline_code: elements.managerAirline.value,
      title: elements.managerTitle.value.trim(),
      content: elements.managerContent.value.trim(),
      is_active: elements.managerActive.checked,
      updated_by: state.userId,
    };
  }

  function setManagerFormBusy(busy) {
    elements.managerSave.disabled = busy;
    elements.managerSave.textContent = busy ? 'Salvando...' : 'Salvar texto';
  }

  function cancelManagerEdit() {
    state.editingTextId = null;
    state.organizedBlocks=[];state.organized=false;state.sourceAtOrganize='';state.activePreview='original';state.suggestedProfileKey='';state.parsed=null;
    if (!elements.managerForm) return;
    elements.managerForm.reset();
    elements.managerAirline.value = state.airlineCode || elements.airline.value;
    elements.managerActive.checked = true;
    elements.managerFormTitle.textContent = 'Novo texto complementar';
    elements.managerCancel.classList.add('hidden');
    elements.managerMessage.textContent = '';
  }

  async function saveManagerText(event) {
    event.preventDefault();
    if (!canManage() || !state.client) return;
    const payload = managerPayload();
    if (!payload.airline_code || !payload.title || !payload.content) return;
    const generation = operationGeneration();
    setManagerFormBusy(true);
    elements.managerMessage.textContent = '';
    let result;
    if (state.editingTextId) {
      result = await state.client.from('quote_complementary_texts').update(payload).eq('id', state.editingTextId).eq('organization_id', state.organizationId);
    } else {
      result = await state.client.from('quote_complementary_texts').insert({
        ...payload,
        created_by: state.userId,
      });
    }
    if (!isCurrent(generation)) return;
    setManagerFormBusy(false);
    if (result.error) {
      elements.managerMessage.textContent = 'Não foi possível salvar. O conteúdo preenchido foi preservado.';
      elements.managerMessage.className = 'quote-message error';
      return;
    }
    const savedAirline = payload.airline_code;
    cancelManagerEdit();
    elements.managerAirline.value = savedAirline;
    if (savedAirline === state.airlineCode) await loadTexts();
    else await loadManagerTexts(savedAirline);
    elements.managerMessage.textContent = 'Texto salvo.';
    elements.managerMessage.className = 'quote-message success';
  }

  function editManagerText(item) {
    state.editingTextId = item.id;
    elements.managerAirline.value = item.airline_code;
    elements.managerTitle.value = item.title;
    elements.managerContent.value = item.content;
    elements.managerActive.checked = item.is_active;
    elements.managerFormTitle.textContent = 'Editar texto complementar';
    elements.managerCancel.classList.remove('hidden');
    elements.managerTitle.focus();
  }

  async function toggleManagerText(item) {
    if (!canManage() || !state.client) return;
    const generation = operationGeneration();
    const { error } = await state.client
      .from('quote_complementary_texts')
      .update({ is_active: !item.is_active, updated_by: state.userId })
      .eq('id', item.id)
      .eq('organization_id', state.organizationId);
    if (!isCurrent(generation)) return;
    if (error) {
      elements.managerMessage.textContent = 'Não foi possível alterar a situação do texto.';
      elements.managerMessage.className = 'quote-message error';
      return;
    }
    if (item.airline_code === state.airlineCode) await loadTexts();
    else await loadManagerTexts(item.airline_code);
  }

  function renderManagerList() {
    if (!elements.managerList || !canManage()) return;
    elements.managerList.replaceChildren();
    const code = elements.managerAirline.value;
    const items = state.texts.filter((item) => item.airline_code === code);
    if (!items.length) {
      elements.managerList.appendChild(element('div', 'quote-empty', 'Nenhum texto cadastrado para esta companhia.'));
      return;
    }
    items.forEach((item) => {
      const row = element('article', 'quote-manager-item');
      const info = element('div');
      info.append(element('strong', '', item.title), element('p', '', item.content));
      info.appendChild(element('span', `quote-manager-status ${item.is_active ? '' : 'inactive'}`.trim(), item.is_active ? 'Ativo' : 'Inativo'));
      const actions = element('div', 'quote-manager-item-actions');
      const edit = element('button', 'btn secondary', 'Editar');
      edit.type = 'button'; edit.addEventListener('click', () => editManagerText(item));
      const toggle = element('button', 'btn secondary', item.is_active ? 'Desativar' : 'Ativar');
      toggle.type = 'button'; toggle.addEventListener('click', () => toggleManagerText(item));
      actions.append(edit, toggle);
      row.append(info, actions);
      elements.managerList.appendChild(row);
    });
  }

  async function loadManagerTexts(code) {
    if (!canManage() || !state.client) return;
    const generation = operationGeneration();
    elements.managerList.replaceChildren(element('div', 'quote-loading', 'Carregando textos...'));
    const { data, error } = await state.client
      .from('quote_complementary_texts')
      .select('id,airline_code,title,content,is_active,created_at,updated_at')
      .eq('organization_id', state.organizationId)
      .eq('airline_code', code)
      .order('title', { ascending: true });
    if (!isCurrent(generation)) return;
    if (error) {
      elements.managerList.replaceChildren(element('div', 'quote-error', 'Não foi possível carregar os textos.'));
      return;
    }
    if (code === state.airlineCode) state.texts = data || [];
    else {
      state.texts = [...state.texts.filter((item) => item.airline_code !== code), ...(data || [])];
    }
    renderManagerList();
    renderComplementaryTexts();
  }

  function showManager() {
    if (!canManage()) return;
    elements.builder.classList.add('hidden');
    elements.manager.classList.remove('hidden');
    elements.managerAirline.value = state.airlineCode;
    cancelManagerEdit();
    loadManagerTexts(state.airlineCode);
  }

  function hideManager() {
    elements.manager.classList.add('hidden');
    elements.builder.classList.remove('hidden');
    cancelManagerEdit();
  }

  function reset() {
    state.generation++;
    state.client = null;
    state.organizationId = null;
    state.userId = null;
    state.role = null;
    state.airlineCode = '';
    state.blocks = [];
    state.texts = [];
    state.loadingTexts = false;
    state.profileOrder = [];
    state.profileOrderId = null;
    state.loadingProfileOrder = false;
    state.savingProfileOrder = false;
    state.editingTextId = null;
    if (!elements.root) return;
    elements.source.value = '';
    elements.gds.value = '';
    elements.blocks.replaceChildren();
    elements.texts.replaceChildren();
    elements.profiles.replaceChildren();
    elements.output.textContent = 'Cole o texto original do GDS e inclua os blocos desejados.';
    elements.originalOutput.textContent='Cole o texto original do GDS.';
    elements.output.classList.add('quote-preview-placeholder');
    elements.manager.classList.add('hidden');
    elements.builder.classList.remove('hidden');
    setPreviewTab('original');
    setMessage('');
    cancelManagerEdit();
  }

  async function open(client, context) {
    if (!elements.root || !client || !context?.organizationId || !context?.userId) return;
    const changed = state.client !== client || state.organizationId !== context.organizationId || state.userId !== context.userId;
    state.client = client;
    state.organizationId = context.organizationId;
    state.userId = context.userId;
    state.role = context.role;
    elements.manage.classList.toggle('hidden', !canManage());
    if (changed) {
      state.generation++;
      state.blocks = [];
      state.texts = [];
      state.profileOrder = [];
      state.profileOrderId = null;
      state.organizedBlocks=[];state.organized=false;state.sourceAtOrganize='';state.parsed=null;state.suggestedProfileKey='';
      state.airlineCode = elements.airline.value || airlines()[0]?.code || '';
      elements.source.value = '';
      elements.gds.value = '';
      elements.managerAirline.value = state.airlineCode;
      renderBlocks();
      renderAvailable();
      await Promise.all([loadTexts(), loadProfileOrder()]);
    }
  }

  function init() {
    const root = document.getElementById('quotationBuilder');
    if (!root) return;
    Object.assign(elements, {
      root,
      builder: document.getElementById('quotationBuilderWorkspace'),
      manager: document.getElementById('quotationManager'),
      manage: document.getElementById('quotationManageButton'),
      managerClose: document.getElementById('quotationManagerClose'),
      gds: document.getElementById('quotationGds'),
      airline: document.getElementById('quotationAirline'),
      source: document.getElementById('quotationSource'),
      profiles: document.getElementById('quotationProfiles'),
      texts: document.getElementById('quotationTexts'),
      output: document.getElementById('quotationPreview'),
      originalOutput:document.getElementById('quotationOriginalPreview'),
      originalPanel:document.getElementById('quotationOriginalPanel'),
      organizedPanel:document.getElementById('quotationOrganizedPanel'),
      tabOriginal:document.getElementById('quotationTabOriginal'),
      tabOrganized:document.getElementById('quotationTabOrganized'),
      blocks: document.getElementById('quotationBlocks'),
      warnings:document.getElementById('quotationWarnings'),
      count: document.getElementById('quotationBlockCount'),
      copy: document.getElementById('quotationCopy'),
      copyEmail:document.getElementById('quotationCopyEmail'),
      organize:document.getElementById('quotationOrganize'),
      clear: document.getElementById('quotationClear'),
      message: document.getElementById('quotationMessage'),
      managerForm: document.getElementById('quotationManagerForm'),
      managerFormTitle: document.getElementById('quotationManagerFormTitle'),
      managerAirline: document.getElementById('quotationManagerAirline'),
      managerTitle: document.getElementById('quotationManagerTitle'),
      managerContent: document.getElementById('quotationManagerContent'),
      managerActive: document.getElementById('quotationManagerActive'),
      managerSave: document.getElementById('quotationManagerSave'),
      managerCancel: document.getElementById('quotationManagerCancel'),
      managerMessage: document.getElementById('quotationManagerMessage'),
      managerList: document.getElementById('quotationManagerList'),
    });
    fillAirlineSelect(elements.airline);
    fillAirlineSelect(elements.managerAirline);
    state.airlineCode = elements.airline.value;
    elements.airline.addEventListener('change', changeAirline);
    elements.source.addEventListener('input',handleSourceInput);
    elements.copy.addEventListener('click', copyQuotation);
    elements.copyEmail.addEventListener('click',copyQuotationEmail);
    elements.organize.addEventListener('click',organizeQuotation);
    elements.tabOriginal.addEventListener('click',()=>setPreviewTab('original'));
    elements.tabOrganized.addEventListener('click',()=>setPreviewTab('organized'));
    elements.clear.addEventListener('click', clearQuotation);
    elements.manage.addEventListener('click', showManager);
    elements.managerClose.addEventListener('click', hideManager);
    elements.managerForm.addEventListener('submit', saveManagerText);
    elements.managerCancel.addEventListener('click', cancelManagerEdit);
    elements.managerAirline.addEventListener('change', (event) => {
      const code = event.currentTarget.value;
      cancelManagerEdit();
      elements.managerAirline.value = code;
      loadManagerTexts(code);
    });
    renderBlocks();
    renderAvailable();
    setPreviewTab('original');
  }

  global.QuotationBuilderCore = Object.freeze({ PROFILE_FIELD_LABELS, profileText,profileBaggageText, composeQuotation, orderProfileEntries,parseSabreFlight,parseAmadeusFlight,detectGds,detectAirlineCode,parseSabreQuotation,parseAmadeusQuotation,parseQuotation,parsePassengerValues,parseAmadeusPassengerValues,connectionMinutes,splitJourneys,groupJourneys,roundMoney,composeOrganized,escapeHtml,suggestedProfile,normalizeAirportNames,buildQuotationPlainText,buildQuotationEmailHtml,writeQuotationClipboard });
  global.QuotationBuilder = Object.freeze({ init, open, reset });
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
})(typeof window === 'undefined' ? globalThis : window);

