const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const fs   = require('fs');
const axios = require('axios');

const BOT_TOKEN       = process.env.BOT_TOKEN;
const CLIENT_ID       = process.env.CLIENT_ID;
const GUILD_ID        = process.env.GUILD_ID;
const CANAL_REMINDER  = process.env.CANAL_REMINDER;
const CANAL_DAILY_VOZ = (process.env.CANAL_DAILY_VOZ || '').trim();
const CANAL_DAILY_LOG = (process.env.CANAL_DAILY_LOG || '').trim();
const DATA_FILE       = './impedimentos.json';

const JIRA_DOMAIN       = 'the-devs-tecs.atlassian.net';
const JIRA_EMAIL        = 'issami.umeoka@gmail.com';
const JIRA_TOKEN        = 'ATATT3xFfGF0svI2Z2N2qjGLOB_FY3PNleVSGIXNsbT2CLqvSpxuEdYuI5e4iylxWVP4dzManHS5j_-Qui9mkIYkYVWDvPDUBPLz5Od76K6xb6oZJ5e-LhCLrVhmtcNEOiNSqW6tkPNR1e1n_XwQSbZrk_iwK2sNnAlNA_NXBy0Ob73kMGdaoUw=85A7CD10';
const JIRA_BOARD        = 1;
const JIRA_SPRINT_ID    = 68;
const JIRA_SPRINT_NAME  = 'SCRUM Sprint 3';
const JIRA_PROJECT      = 'SCRUM';
const JIRA_DEVOPS_LABEL = 'devops';
const JIRA_DIAS_PARADA  = 7;
const JIRA_BOARD_URL    = 'https://the-devs-tecs.atlassian.net/jira/software/projects/SCRUM/boards/1';
const jiraAuth    = 'Basic ' + Buffer.from(JIRA_EMAIL + ':' + JIRA_TOKEN).toString('base64');
const jiraHeaders = { 'Authorization': jiraAuth, 'Accept': 'application/json' };

const JIRA_MEMBROS = [
  { nome: 'Otávio Vianna Lima',        accountId: '61bae2acf19b53006a9cdc45' },
  { nome: 'Issami Umeoka',             accountId: '712020:84525927-9631-4c24-adfa-bee26d5c0a26' },
  { nome: 'Guilherme Almeida',         accountId: '712020:1dadb4c4-bc15-4454-aa9c-29e7d4eea8c3' },
  { nome: 'Guilherme Almeida Camargo', accountId: '712020:1c63f1bf-e0d5-4e90-a3b1-52c6af494f75' },
  { nome: 'Gustavo Camargo',           accountId: '712020:a81b9d69-9e0e-45ed-b0ba-2595fb50212b' },
  { nome: 'Tiago Freitas',             accountId: '712020:90d6d35f-ecb6-43b7-b81f-6f27fb768613' },
  { nome: 'Matheus de Castro',         accountId: '712020:fc3f9028-2b3c-44eb-8268-67eafe4e1d3b' },
];

// Proxy n8n — o bot não chama o Jira diretamente, usa o n8n como intermediário
const N8N_PROXY = 'https://n8n-4fdg.onrender.com/webhook/jira-proxy';

const jiraProxy = async (tipo, extra) => {
  try {
    let url = N8N_PROXY + '?tipo=' + tipo;
    if (extra) url += '&extra=' + encodeURIComponent(extra);
    console.log('[PROXY]', url);
    const res = await axios.get(url, { timeout: 20000, validateStatus: () => true });
    console.log('[PROXY STATUS]', res.status, '| issues:', res.data?.issues?.length ?? Object.keys(res.data||{}).slice(0,4));
    return res.data || {};
  } catch(e) {
    console.log('[PROXY ERROR]', e.message);
    return { __error: e.message };
  }
};

// Cache da sprint
let _cache = null, _cacheTime = 0;

const getSprintIssues = async (extraFilter) => {
  const now = Date.now();
  if (_cache && now - _cacheTime < 60000) {
    console.log('[CACHE]', _cache.length, 'issues');
    return { issues: extraFilter ? extraFilter(_cache) : _cache };
  }
  const res = await jiraProxy('sprint');
  const issues = res.issues || [];
  console.log('[PROXY] Sprint issues:', issues.length);
  _cache = issues; _cacheTime = now;
  return { issues: extraFilter ? extraFilter(issues) : issues };
};

const jiraGet = async (url) => {
  // Para changelog e issue individual — extrair key da URL
  const keyMatch = url.match(/\/issue\/([A-Z]+-\d+)/);
  if (keyMatch) {
    if (url.includes('/changelog')) {
      const res = await jiraProxy('changelog', keyMatch[1]);
      return res.changelog || {};
    }
    const res = await jiraProxy('changelog', keyMatch[1]);
    return res.issue || {};
  }
  if (url.includes('/backlog')) return jiraProxy('backlog');
  if (url.includes('labels')) return jiraProxy('devops');
  if (url.includes('sprint is EMPTY')) return jiraProxy('semsprint');
  return jiraProxy('sprint');
};

const jiraSearch = async (jql, fields, maxResults) => {
  maxResults = maxResults || 50;
  if (jql.includes('sprint') && !jql.includes('sprint is EMPTY')) {
    let filter = null;
    if (jql.includes('assignee is EMPTY') || jql.includes('assignee IS EMPTY')) filter = a => a.filter(i => !i.fields.assignee);
    if (jql.includes('"Em Andamento"')) filter = a => a.filter(i => (i.fields.status?.name||'').includes('Andamento'));
    const updM = jql.match(/updated[^"]*"(\d{4}-\d{2}-\d{2})"/);
    if (updM) { const lim = new Date(updM[1]); filter = a => a.filter(i => new Date(i.fields.updated) <= lim); }
    if (jql.includes('assignee = "')) {
      const acc = jql.match(/assignee[^"]*"([^"]+)"/)?.[1];
      if (acc) filter = a => a.filter(i => i.fields.assignee?.accountId === acc);
    }
    const res = await getSprintIssues(filter);
    return { issues: (res.issues||[]).slice(0, maxResults) };
  }
  if (jql.includes('sprint is EMPTY')) return jiraProxy('semsprint');
  if (jql.includes('labels')) return jiraProxy('devops');
  return jiraProxy('sprint');
};

const statusEmoji = s => { const n=(s||'').toLowerCase(); if(n.includes('conclu')||n.includes('done')) return '✅'; if(n.includes('andamento')||n.includes('progress')) return '🔄'; if(n.includes('lise')||n.includes('review')) return '🔍'; if(n.includes('fazer')) return '📋'; return '❓'; };
const fmtDate   = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
const diasDesde = iso => iso ? Math.floor((Date.now()-new Date(iso).getTime())/86400000) : 999;


// Helper: converte SCRUM-XX em links clicáveis no texto
const linkifyScrum = (txt) => txt.replace(/\b(SCRUM-\d+)\b/g, '[$1](https://the-devs-tecs.atlassian.net/browse/$1)');
function loadData() { if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE,'{}'); try { return JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); } catch { return {}; } }
function saveData(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d,null,2)); }
function getWeekKey(date) { date=date||new Date(); const d=new Date(date); d.setHours(0,0,0,0); d.setDate(d.getDate()+4-(d.getDay()||7)); const y=new Date(d.getFullYear(),0,1); const w=Math.ceil((((d-y)/86400000)+1)/7); return 'semana-'+d.getFullYear()+'-'+String(w).padStart(2,'0'); }
function getSprintKey() { return 'sprint-3-2026'; }
function generateId() { return Date.now().toString(36)+Math.random().toString(36).substr(2,4); }
function formatDate(iso) { return new Date(iso).toLocaleDateString('pt-BR'); }
function formatTime(iso) { return new Date(iso).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}); }
function getDayLabel(date) { date=date||new Date(); return ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'][date.getDay()]; }

function migrarImpedimentosAbertos(data) {
  const sa=getWeekKey(); if(!data[sa]) data[sa]={};
  for (const ch of Object.keys(data).filter(k=>k.startsWith('semana-')&&k!==sa)) {
    for (const [uid,dev] of Object.entries(data[ch])) {
      if (uid.startsWith('_')) continue;
      const ab=(dev.impedimentos||[]).filter(i=>!i.resolvido&&!i.migrado); if(!ab.length) continue;
      if(!data[sa][uid]) data[sa][uid]={nome:dev.nome,impedimentos:[]};
      for (const imp of ab) { imp.migrado=true; if(!data[sa][uid].impedimentos.some(i=>i.id===imp.id)) data[sa][uid].impedimentos.push({...imp,migrado:false,arrastado:true}); }
    }
  }
  saveData(data);
}

let dailyAtiva = null;
async function getTodosMembros(guild) { await guild.members.fetch(); return guild.members.cache.filter(m=>!m.user.bot); }
function getNomeExibicao(m) { return m.nickname||m.user.displayName||m.user.username; }

async function iniciarDaily(guild, membrosPresentes) {
  const agora=new Date().toISOString();
  dailyAtiva={inicio:agora,presentes:new Set(membrosPresentes.map(m=>m.id)),presentesNomes:new Map(membrosPresentes.map(m=>[m.id,getNomeExibicao(m)]))};
  const data=loadData(),semana=getWeekKey(); if(!data[semana]) data[semana]={}; if(!data[semana]._dailys) data[semana]._dailys=[]; saveData(data);
  const canal=await guild.channels.fetch(CANAL_DAILY_LOG).catch(()=>null); if(!canal) return;
  await canal.send({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('📡 Daily Iniciada Automaticamente')
    .addFields({name:'🕐 Início',value:formatTime(agora),inline:true},{name:'📅 Data',value:formatDate(agora),inline:true},{name:'👥 No canal',value:membrosPresentes.length+' membros',inline:true},{name:'✅ Presentes',value:membrosPresentes.map(m=>getNomeExibicao(m)).join(', ')})
    .setFooter({text:'O registro será finalizado quando todos saírem do canal'}).setTimestamp()]});
}

async function adicionarMembroDaily(guild, member) {
  if(!dailyAtiva||dailyAtiva.presentes.has(member.id)) return;
  dailyAtiva.presentes.add(member.id); dailyAtiva.presentesNomes.set(member.id,getNomeExibicao(member));
  const canal=await guild.channels.fetch(CANAL_DAILY_LOG).catch(()=>null); if(!canal) return;
  await canal.send({embeds:[new EmbedBuilder().setColor(0x1565C0).setTitle('➕ Membro entrou na Daily').setDescription('**'+getNomeExibicao(member)+'** entrou e foi registrado como presente.').setTimestamp()]});
}

async function finalizarDaily(guild) {
  if(!dailyAtiva) return;
  const agora=new Date(),inicio=new Date(dailyAtiva.inicio),min=Math.floor((agora-inicio)/60000),seg=Math.floor(((agora-inicio)%60000)/1000);
  const todos=await getTodosMembros(guild),ausentes=todos.filter(m=>!dailyAtiva.presentes.has(m.id));
  const data=loadData(),semana=getWeekKey(inicio),sprint=getSprintKey();
  if(!data[semana]) data[semana]={}; if(!data[semana]._dailys) data[semana]._dailys=[];
  if(!data[sprint]) data[sprint]={}; if(!data[sprint]._dailys) data[sprint]._dailys=[];
  const reg={id:generateId(),data:inicio.toISOString(),diaSemana:getDayLabel(inicio),inicio:dailyAtiva.inicio,fim:agora.toISOString(),duracaoMin:min,
    presentes:[...dailyAtiva.presentesNomes.entries()].map(([id,nome])=>({id,nome})),
    ausentes:ausentes.map(m=>({id:m.id,nome:getNomeExibicao(m)})),totalMembros:todos.size};
  data[semana]._dailys.push(reg); data[sprint]._dailys.push(reg); saveData(data); dailyAtiva=null;
  const canal=await guild.channels.fetch(CANAL_DAILY_LOG).catch(()=>null); if(!canal) return;
  const presNomes=[...reg.presentes.map(p=>p.nome)].join(', ');
  const ausNomes=ausentes.map(m=>getNomeExibicao(m)).join(', ')||'Nenhum — 100% de presença! 🎉';
  await canal.send({embeds:[new EmbedBuilder().setColor(ausentes.length===0?0x2E7D32:0xF57F17).setTitle('📋 Daily Finalizada')
    .addFields({name:'🕐 Início',value:formatTime(reg.inicio),inline:true},{name:'🕑 Fim',value:formatTime(reg.fim),inline:true},{name:'⏱️ Duração',value:(min>0?min+'min ':'')+seg+'s',inline:true},
      {name:'✅ Presentes ('+reg.presentes.length+')',value:presNomes},{name:'❌ Ausentes ('+ausentes.length+')',value:ausNomes})
    .setFooter({text:'QA DevOps Bot · '+getDayLabel(inicio)+', '+formatDate(inicio.toISOString())}).setTimestamp()]});
}

function agendarLembreteDiario() {
  function prox() { const a=new Date(),b=new Date(); b.setHours(7,0,0,0); if(a>=b) b.setDate(b.getDate()+1); return b-a; }
  function tick() { const d=new Date().getDay(); if(d>=1&&d<=5) enviarLembrete(); setTimeout(tick,prox()); }
  setTimeout(tick,prox()); console.log('⏰ Lembrete diário agendado');
}

async function enviarLembrete() {
  const canal=await client.channels.fetch(CANAL_REMINDER).catch(()=>null); if(!canal) return;
  const data=loadData(); migrarImpedimentosAbertos(data);
  const semana=getWeekKey(),devs=data[semana]||{}; let ab=0,re=0,ar=0;
  for (const [k,dev] of Object.entries(devs)) { if(k.startsWith('_')) continue; ab+=(dev.impedimentos||[]).filter(i=>!i.resolvido).length; re+=(dev.impedimentos||[]).filter(i=>i.resolvido).length; ar+=(dev.impedimentos||[]).filter(i=>!i.resolvido&&i.arrastado).length; }
  const td=(data[semana]?._dailys||[]).length;
  let desc='Bom dia, time! 👋\n\n📡 A daily será registrada **automaticamente** quando '+(process.env.DAILY_MIN||3)+'+ membros entrarem no canal de voz **Daily**.\n\n📊 Esta semana:\n🗓️ Dailys realizadas: **'+td+'** · 🔴 Impedimentos abertos: **'+ab+'** · ✅ Resolvidos: **'+re+'**';
  if(ar>0) desc+='\n⚠️ **'+ar+'** impedimento(s) arrastado(s) da semana anterior ainda em aberto';
  desc+='\n\nSe tiver algum impedimento:\n> **/impedimento** `<descrição>` `[tarefa: SCRUM-XX]`';
  await canal.send({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('📋 Daily Check — '+getDayLabel()).setDescription(desc).setFooter({text:'QA DevOps Bot · The-Devs · Tecsus'}).setTimestamp()]});
  if(new Date().getDay()===1) await enviarResumoSemanalAnterior();
}

async function enviarResumoSemanalAnterior() {
  const canal=await client.channels.fetch(CANAL_DAILY_LOG).catch(()=>null); if(!canal) return;
  const sp=new Date(); sp.setDate(sp.getDate()-7);
  const data=loadData(),dailys=data[getWeekKey(sp)]?._dailys||[];
  if(!dailys.length) { await canal.send({embeds:[new EmbedBuilder().setColor(0xB71C1C).setTitle('📊 Resumo da Semana Anterior').setDescription('❌ Nenhuma daily foi registrada na semana passada.').setTimestamp()]}); return; }
  const pm=new Map();
  for (const d of dailys) { for (const p of d.presentes) { if(!pm.has(p.nome)) pm.set(p.nome,0); pm.set(p.nome,pm.get(p.nome)+1); } for (const a of d.ausentes) { if(!pm.has(a.nome)) pm.set(a.nome,0); } }
  const total=dailys.length; let rd='';
  for (const dia of ['Segunda','Terça','Quarta','Quinta','Sexta']) {
    const d=dailys.find(x=>x.diaSemana===dia);
    if(d) rd+='**'+dia+':** ✅ '+d.presentes.length+'/'+d.totalMembros+' ('+Math.round(d.presentes.length/d.totalMembros*100)+'%) — '+d.duracaoMin+'min'+(d.ausentes.length?' — ❌ '+d.ausentes.map(a=>a.nome).join(', '):'')+'\n';
    else rd+='**'+dia+':** ❌ Não realizada\n';
  }
  let ri=''; for (const [nome,n] of [...pm.entries()].sort((a,b)=>b[1]-a[1])) ri+=nome.padEnd(12)+' '+'█'.repeat(n)+'░'.repeat(Math.max(0,total-n))+' '+n+'/'+total+'\n';
  await canal.send({embeds:[new EmbedBuilder().setColor(total>=3?0x2E7D32:0xB71C1C).setTitle('📊 Resumo de Presença — Semana Anterior')
    .addFields({name:(total>=3?'✅':'⚠️')+' Dailys realizadas',value:'**'+total+'/semana** (mínimo: 3) — '+(total>=3?'atingido ✅':'NÃO atingido ❌')},
      {name:'📅 Por dia',value:rd||'—'},{name:'👤 Presença individual',value:'```\n'+ri+'```'})
    .setFooter({text:'QA DevOps Bot · The-Devs · Tecsus'}).setTimestamp()]});
}

async function registerCommands() {
  const commands=[
    new SlashCommandBuilder().setName('impedimento').setDescription('Registrar um impedimento ou dificuldade').addStringOption(o=>o.setName('descricao').setDescription('Descreva o impedimento').setRequired(true)).addStringOption(o=>o.setName('tarefa').setDescription('Issue relacionada (ex: SCRUM-91)').setRequired(false)),
    new SlashCommandBuilder().setName('impedimento-resolvido').setDescription('Marcar um impedimento como resolvido').addStringOption(o=>o.setName('id').setDescription('ID do impedimento').setRequired(true)),
    new SlashCommandBuilder().setName('meus-impedimentos').setDescription('Ver seus impedimentos desta sprint'),
    new SlashCommandBuilder().setName('impedimentos-time').setDescription('Ver todos os impedimentos do time esta semana'),
    new SlashCommandBuilder().setName('limpar-resolvidos-semana').setDescription('Remove impedimentos resolvidos da semana atual'),
    new SlashCommandBuilder().setName('limpar-resolvidos-tudo').setDescription('Remove impedimentos resolvidos de todas as semanas'),
    new SlashCommandBuilder().setName('limpar-impedimentos-semana').setDescription('Remove TODOS os impedimentos da semana atual'),
    new SlashCommandBuilder().setName('limpar-impedimentos-tudo').setDescription('Remove TODOS os impedimentos de todas as semanas'),
    new SlashCommandBuilder().setName('backlog').setDescription('Lista as issues do backlog'),
    new SlashCommandBuilder().setName('issues-sem-responsavel').setDescription('Issues da sprint sem ninguém atribuído'),
    new SlashCommandBuilder().setName('issues-devops').setDescription('Issues com label devops'),
    new SlashCommandBuilder().setName('issues-paradas').setDescription('Issues Em Andamento sem atualização há mais de 7 dias'),
    new SlashCommandBuilder().setName('changelog-issue').setDescription('Histórico de uma issue específica').addStringOption(o=>o.setName('issue').setDescription('Chave ou número da issue (ex: SCRUM-85 ou 85)').setRequired(true).setAutocomplete(true)),
    new SlashCommandBuilder().setName('resumo-jira').setDescription('Relatório completo da sprint com todas as issues'),
    new SlashCommandBuilder()
      .setName('issue-responsavel')
      .setDescription('Ver issues da sprint de um membro do time')
      .addStringOption(o => o
        .setName('membro')
        .setDescription('Selecione o membro')
        .setRequired(true)
        .addChoices(
          {name:'Otávio Vianna Lima',   value:'61bae2acf19b53006a9cdc45'},
          {name:'Issami Umeoka',        value:'712020:84525927-9631-4c24-adfa-bee26d5c0a26'},
          {name:'Guilherme Almeida',    value:'712020:1dadb4c4-bc15-4454-aa9c-29e7d4eea8c3'},
          {name:'Guilherme Camargo',    value:'712020:1c63f1bf-e0d5-4e90-a3b1-52c6af494f75'},
          {name:'Gustavo Camargo',      value:'712020:a81b9d69-9e0e-45ed-b0ba-2595fb50212b'},
          {name:'Tiago Freitas',        value:'712020:90d6d35f-ecb6-43b7-b81f-6f27fb768613'},
          {name:'Matheus de Castro',    value:'712020:fc3f9028-2b3c-44eb-8268-67eafe4e1d3b'}
        )),
    new SlashCommandBuilder().setName('confluence').setDescription('Acessa páginas do Confluence').addStringOption(o=>o.setName('pagina').setDescription('Selecione a página').setRequired(true).addChoices(
      {name:'📖 User Stories',         value:'confluence-userstories'},
      {name:'📋 Requisitos do Projeto', value:'confluence-requisitos'},
      {name:'⚖️ Regras de Negócio',     value:'confluence-regras'},
      {name:'📦 Backlog do Produto',    value:'confluence-backlog'},
      {name:'📑 Backlog Sprint 1',      value:'confluence-sprint1'},
      {name:'📑 Backlog Sprint 2',      value:'confluence-sprint2'},
      {name:'📑 Backlog Sprint 3',      value:'confluence-sprint3'},
      {name:'📂 Listar todas as páginas', value:'confluence-list'}
    )),
    new SlashCommandBuilder().setName('user-stories').setDescription('Lista as user stories do projeto (Confluence)'),
    new SlashCommandBuilder().setName('requisitos').setDescription('Lista os requisitos do projeto (Confluence)'),
    new SlashCommandBuilder().setName('regras-de-negocio').setDescription('Lista as regras de negócio do projeto (Confluence)'),
    new SlashCommandBuilder().setName('backlog-produto').setDescription('Lista o backlog do produto (Confluence)'),
    new SlashCommandBuilder().setName('ajuda').setDescription('Lista todos os comandos disponíveis'),
  ].map(c=>c.toJSON());
  const rest=new REST({version:'10'}).setToken(BOT_TOKEN);
  try { await rest.put(Routes.applicationGuildCommands(CLIENT_ID,GUILD_ID),{body:commands}); console.log('✅ Slash commands registrados'); }
  catch(e) { console.error('❌ Erro ao registrar commands:',e); }
}

const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMessages,GatewayIntentBits.GuildVoiceStates,GatewayIntentBits.GuildMembers]});

client.on('voiceStateUpdate',async(oldState,newState)=>{
  const guild=newState.guild||oldState.guild;
  if(newState.member?.user?.bot||oldState.member?.user?.bot) return;
  const oldCh=(oldState.channelId||'').trim(),newCh=(newState.channelId||'').trim(),alvo=CANAL_DAILY_VOZ.trim();
  console.log('[VOZ] '+getNomeExibicao(newState.member||oldState.member)+' | old:'+oldCh+' → new:'+newCh);
  const entrou=newCh===alvo&&oldCh!==alvo,saiu=oldCh===alvo&&newCh!==alvo;
  if(entrou){const cv=await guild.channels.fetch(alvo).catch(()=>null);if(!cv)return;const membros=cv.members.filter(m=>!m.user.bot),minimo=parseInt(process.env.DAILY_MIN||'3',10);console.log('[VOZ] Membros:',membros.size,'| mínimo:',minimo);if(!dailyAtiva&&membros.size>=minimo)await iniciarDaily(guild,[...membros.values()]);else if(dailyAtiva)await adicionarMembroDaily(guild,newState.member);}
  if(saiu&&dailyAtiva){const cv=await guild.channels.fetch(alvo).catch(()=>null);if(!cv)return;if(cv.members.filter(m=>!m.user.bot).size===0)await finalizarDaily(guild);}
});

client.on('error',err=>{if(err?.code===10062)return;console.error('[CLIENT ERROR]',err?.message||err);});
process.on('unhandledRejection',err=>{if(err?.code===10062)return;console.error('[UNHANDLED]',err?.message||err);});
process.on('uncaughtException', err=>{if(err?.code===10062)return;console.error('[UNCAUGHT]', err?.message||err);});

client.once('ready',async()=>{
  console.log('✅ Bot online: '+client.user.tag);
  console.log('✅ Versão: autocomplete + links clicáveis + proxy n8n');
  await registerCommands();
  agendarLembreteDiario();

});

client.on('interactionCreate',async interaction=>{
  // Autocomplete de issues Jira
  if(interaction.isAutocomplete()) {
    const cmd = interaction.commandName;
    const focused = interaction.options.getFocused().toUpperCase().replace(/[^A-Z0-9-]/g,'');
    if(cmd==='changelog-issue') {
      try {
        const res = await getSprintIssues(null);
        const issues = res.issues || [];
        const query = focused.replace('SCRUM-','');
        const filtered = issues
          .filter(i => {
            if(!focused) return true;
            const num = i.key.replace('SCRUM-','');
            return i.key.includes(focused) || num.startsWith(query) || i.fields.summary.toLowerCase().includes(focused.toLowerCase());
          })
          .slice(0,25)
          .map(i => ({ name: i.key+' — '+i.fields.summary.substring(0,80), value: i.key }));
        await interaction.respond(filtered);
      } catch(e) { try { await interaction.respond([]); } catch(_) {} }
    }
    return;
  }
  if(!interaction.isChatInputCommand()) return;
  const {commandName,user}=interaction;
  const data=loadData(),semana=getWeekKey(),sprint=getSprintKey();
  migrarImpedimentosAbertos(data);
  if(!data[semana]) data[semana]={};
  if(!data[semana][user.id]) data[semana][user.id]={nome:user.username,impedimentos:[]};
  if(!data[sprint]) data[sprint]={};
  if(!data[sprint][user.id]) data[sprint][user.id]={nome:user.username,impedimentos:[]};
  const defer=async()=>{try{await interaction.deferReply();}catch(e){if(e?.code===10062)return false;throw e;}return true;};

  if(commandName==='impedimento'){
    const descricao=interaction.options.getString('descricao'),tarefa=interaction.options.getString('tarefa')||null;
    const id=generateId(),agora=new Date().toISOString(),novo={id,descricao,tarefa,data:agora,resolvido:false,dataResolucao:null,arrastado:false};
    data[semana][user.id].impedimentos.push(novo);data[sprint][user.id].impedimentos.push(novo);saveData(data);
    const fields=[{name:'👤 Dev',value:user.username,inline:true},{name:'🆔 ID',value:'`'+id+'`',inline:true},{name:'📅 Data',value:formatDate(agora),inline:true},{name:'📝 Descrição',value:linkifyScrum(descricao)},{name:'🔴 Status',value:'Aberto',inline:true}];
    if(tarefa)fields.splice(4,0,{name:'🎯 Tarefa',value:tarefa,inline:true});
    await interaction.reply({embeds:[new EmbedBuilder().setColor(0xE65100).setTitle('⚠️ Impedimento Registrado').addFields(fields).setFooter({text:'Use /impedimento-resolvido <id> quando resolver'}).setTimestamp()]});
  }
  else if(commandName==='impedimento-resolvido'){
    const idB=interaction.options.getString('id'),agora=new Date().toISOString();let ok=false,desc='';
    for(const ch of[semana,sprint]){const d=data[ch]?.[user.id];if(!d)continue;const i=d.impedimentos.find(x=>x.id===idB);if(i&&!i.resolvido){i.resolvido=true;i.dataResolucao=agora;ok=true;desc=i.descricao;}}
    if(!ok){await interaction.reply({content:'❌ Impedimento `'+idB+'` não encontrado ou já resolvido.',ephemeral:true});return;}
    saveData(data);
    await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('✅ Impedimento Desbloqueado!').setDescription('**'+user.username+'** resolveu um impedimento 🎉').addFields({name:'🆔 ID',value:'`'+idB+'`',inline:true},{name:'📅 Resolvido em',value:formatDate(agora),inline:true},{name:'📝 Era',value:desc||'—'}).setTimestamp()]});
  }
  else if(commandName==='meus-impedimentos'){
    const lista=data[semana]?.[user.id]?.impedimentos||[];
    if(!lista.length){await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('✅ '+user.username+' não tem impedimentos esta semana').setTimestamp()]});return;}
    const ab=lista.filter(i=>!i.resolvido),re=lista.filter(i=>i.resolvido);let txt='';
    if(ab.length){txt+='**🔴 Abertos:**\n';for(const i of ab)txt+='• `'+i.id+'` — '+linkifyScrum(i.descricao)+(i.tarefa?' *(['+i.tarefa+'](https://the-devs-tecs.atlassian.net/browse/'+i.tarefa+'))*':'')+(i.arrastado?' *(arrastado da semana anterior)*':'')+'\n  📅 '+formatDate(i.data)+'\n';}
    if(re.length){txt+='\n**✅ Resolvidos:**\n';for(const i of re)txt+='• ~~'+i.descricao+'~~'+(i.tarefa?' *('+i.tarefa+')*':'')+' — '+formatDate(i.dataResolucao)+'\n';}
    await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('📋 Impedimentos de '+user.username+' — Esta Semana').setDescription(txt).setFooter({text:'Total: '+lista.length+' | Abertos: '+ab.length+' | Resolvidos: '+re.length}).setTimestamp()]});
  }
  else if(commandName==='impedimentos-time'){
    const uids=Object.keys(data[semana]||{}).filter(k=>!k.startsWith('_'));
    if(!uids.length){await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('🎉 Time sem impedimentos esta semana!').setDescription('Ótimo ritmo!').setTimestamp()]});return;}
    const hoje=new Date(),ini=new Date(hoje);ini.setDate(hoje.getDate()-(hoje.getDay()===0?6:hoje.getDay()-1));
    const fim=new Date(ini);fim.setDate(ini.getDate()+4);
    const fields=[];let tab=0,trb=0,tar=0;
    for(const uid of uids){const dev=data[semana][uid],ab=dev.impedimentos.filter(i=>!i.resolvido),re=dev.impedimentos.filter(i=>i.resolvido),ar=ab.filter(i=>i.arrastado);tab+=ab.length;trb+=re.length;tar+=ar.length;
      let v='';for(const i of ab)v+='🔴 `'+i.id+'` '+linkifyScrum(i.descricao)+(i.tarefa?' *(['+i.tarefa+'](https://the-devs-tecs.atlassian.net/browse/'+i.tarefa+'))*':'')+(i.arrastado?' ⚠️*(anterior)*':'')+' — '+formatDate(i.data)+'\n';for(const i of re)v+='✅ ~~'+i.descricao+'~~'+(i.tarefa?' *('+i.tarefa+')*':'')+' — '+formatDate(i.dataResolucao)+'\n';
      if(!v)v='✅ Nenhum impedimento esta semana';fields.push({name:'👤 '+dev.nome+' ('+ab.length+' aberto · '+re.length+' resolvido)',value:v.substring(0,1020),inline:false});}
    let desc='📅 **'+formatDate(ini.toISOString())+' – '+formatDate(fim.toISOString())+'**\n🔴 Abertos: **'+tab+'** · ✅ Resolvidos: **'+trb+'**';
    if(tar>0)desc+='\n⚠️ **'+tar+'** arrastado(s) da semana anterior';
    await interaction.reply({embeds:[new EmbedBuilder().setColor(tab>0?0xE65100:0x2E7D32).setTitle('📊 Impedimentos do Time — Esta Semana').setDescription(desc).addFields(fields).setFooter({text:'QA DevOps Bot · The-Devs · Tecsus'}).setTimestamp()]});
  }
  else if(commandName==='limpar-resolvidos-semana'){let n=0;for(const[k,dev]of Object.entries(data[semana]||{})){if(k.startsWith('_')||!dev.impedimentos)continue;const a=dev.impedimentos.length;dev.impedimentos=dev.impedimentos.filter(i=>!i.resolvido);n+=a-dev.impedimentos.length;}saveData(data);await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('🧹 Resolvidos removidos — Semana atual').setDescription('**'+n+'** impedimento(s) removido(s).').setTimestamp()]});}
  else if(commandName==='limpar-resolvidos-tudo'){let n=0;for(const ch of Object.keys(data))for(const[k,dev]of Object.entries(data[ch]||{})){if(k.startsWith('_')||!dev?.impedimentos)continue;const a=dev.impedimentos.length;dev.impedimentos=dev.impedimentos.filter(i=>!i.resolvido);n+=a-dev.impedimentos.length;}saveData(data);await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('🧹 Resolvidos removidos — Todas as semanas').setDescription('**'+n+'** impedimento(s) removido(s).').setTimestamp()]});}
  else if(commandName==='limpar-impedimentos-semana'){let n=0;for(const[k,dev]of Object.entries(data[semana]||{})){if(k.startsWith('_')||!dev.impedimentos)continue;n+=dev.impedimentos.length;dev.impedimentos=[];}saveData(data);await interaction.reply({embeds:[new EmbedBuilder().setColor(0xB71C1C).setTitle('🗑️ Impedimentos removidos — Semana atual').setDescription('**'+n+'** impedimento(s) removido(s).').setTimestamp()]});}
  else if(commandName==='limpar-impedimentos-tudo'){let n=0;for(const ch of Object.keys(data))for(const[k,dev]of Object.entries(data[ch]||{})){if(k.startsWith('_')||!dev?.impedimentos)continue;n+=dev.impedimentos.length;dev.impedimentos=[];}saveData(data);await interaction.reply({embeds:[new EmbedBuilder().setColor(0xB71C1C).setTitle('🗑️ Impedimentos removidos — Todo o histórico').setDescription('**'+n+'** impedimento(s) removido(s).').setTimestamp()]});}


  else if(commandName==='backlog'){
    if(!await defer())return;
    const res=await jiraProxy('backlog');
    const issues=res.issues||[];
    if(!issues.length){await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('✅ Backlog vazio').setDescription('Nenhuma user story no backlog.').setTimestamp()]});return;}
    let txt='';for(const i of issues)txt+='['+i.key+'](https://the-devs-tecs.atlassian.net/browse/'+i.key+') **'+i.fields.summary.substring(0,55)+'**\n  ↳ '+(i.fields.issuetype?.name||'História')+'\n';
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('📋 Backlog — '+issues.length+' user stories sem sprint').setDescription('User stories aguardando atribuição a uma sprint.\n\n'+txt.substring(0,3900)).setFooter({text:'Jira · Backlog — [Ver no Jira]('+JIRA_BOARD_URL+')'}).setTimestamp()]});
  }
  else if(commandName==='issues-sem-responsavel'){
    if(!await defer())return;
    const res=await jiraSearch('project='+JIRA_PROJECT+' AND sprint='+JIRA_SPRINT_ID+' AND assignee is EMPTY ORDER BY created ASC','summary,status',50);
    const issues=res.issues||[];
    if(!issues.length){await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('✅ Todas as issues têm responsável').setTimestamp()]});return;}
    let txt='';for(const i of issues)txt+=statusEmoji(i.fields.status.name)+' ['+i.key+'](https://the-devs-tecs.atlassian.net/browse/'+i.key+') '+i.fields.summary.substring(0,60)+'\n  ↳ Status: '+i.fields.status.name+'\n';
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(0xE65100).setTitle('⚠️ Issues sem responsável — '+issues.length+' encontradas').setDescription(txt.substring(0,3900)).setFooter({text:'Sprint: '+JIRA_SPRINT_NAME+' · '+JIRA_BOARD_URL}).setTimestamp()]});
  }
  else if(commandName==='issues-devops'){
    if(!await defer())return;
    const res=await jiraSearch('project='+JIRA_PROJECT+' AND labels="'+JIRA_DEVOPS_LABEL+'" ORDER BY status ASC','summary,status,assignee,labels,updated',50);
    const issues=res.issues||[];
    if(!issues.length){await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x888888).setTitle('⚙️ Nenhuma issue DevOps encontrada').setDescription('Nenhuma issue com label `'+JIRA_DEVOPS_LABEL+'` encontrada.').setTimestamp()]});return;}
    const conc=issues.filter(i=>i.fields.status.name.toLowerCase().includes('conclu')||i.fields.status.name.toLowerCase().includes('done'));
    let txt='';for(const i of issues)txt+=statusEmoji(i.fields.status.name)+' ['+i.key+'](https://the-devs-tecs.atlassian.net/browse/'+i.key+') **'+i.fields.summary.substring(0,55)+'**\n  ↳ '+(i.fields.assignee?.displayName||'Sem responsável')+' · Atualizado: '+fmtDate(i.fields.updated)+'\n';
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(conc.length===issues.length?0x2E7D32:0x2E5FAC).setTitle('⚙️ Issues DevOps — '+issues.length+' total · '+conc.length+' concluídas').setDescription(txt.substring(0,3900)).setFooter({text:'Label: '+JIRA_DEVOPS_LABEL+' · '+JIRA_BOARD_URL}).setTimestamp()]});
  }
  else if(commandName==='issues-paradas'){
    if(!await defer())return;
    const lim=new Date(Date.now()-JIRA_DIAS_PARADA*86400000).toISOString().split('T')[0];
    const res=await jiraSearch('project='+JIRA_PROJECT+' AND sprint='+JIRA_SPRINT_ID+' AND status="Em Andamento" AND updated<="'+lim+'" ORDER BY updated ASC','summary,status,assignee,updated',50);
    const issues=res.issues||[];
    if(!issues.length){await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x2E7D32).setTitle('✅ Nenhuma issue parada').setDescription('Todas as issues Em Andamento foram atualizadas nos últimos '+JIRA_DIAS_PARADA+' dias.').setTimestamp()]});return;}
    let txt='';for(const i of issues)txt+='🚨 ['+i.key+'](https://the-devs-tecs.atlassian.net/browse/'+i.key+') **'+i.fields.summary.substring(0,55)+'**\n  ↳ '+(i.fields.assignee?.displayName||'Sem responsável')+' · Parada há **'+diasDesde(i.fields.updated)+' dias** (última: '+fmtDate(i.fields.updated)+')\n';
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(0xB71C1C).setTitle('🚨 Issues paradas — '+issues.length+' sem atualização há +'+JIRA_DIAS_PARADA+' dias').setDescription(txt.substring(0,3900)).setFooter({text:'Sprint: '+JIRA_SPRINT_NAME+' · Em Andamento há >'+JIRA_DIAS_PARADA+' dias'}).setTimestamp()]});
  }
  else if(commandName==='changelog-issue'){
    if(!await defer())return;
    let key=interaction.options.getString('issue').trim().toUpperCase();
    if(/^\d+$/.test(key))key=JIRA_PROJECT+'-'+key;
    const[ir,cr]=await Promise.all([jiraGet('https://'+JIRA_DOMAIN+'/rest/api/3/issue/'+key+'?fields=summary,status,assignee,created,updated'),jiraGet('https://'+JIRA_DOMAIN+'/rest/api/3/issue/'+key+'/changelog?maxResults=50')]);
    if(ir.__error||!ir.fields){await interaction.editReply({content:'❌ Issue `'+key+'` não encontrada.',ephemeral:true});return;}
    let hist='';for(const e of(cr.values||[]).slice(-15))for(const item of(e.items||[]))if(['status','assignee','priority','summary','Sprint'].includes(item.field))hist+='• **'+fmtDate(e.created)+'** ['+(e.author?.displayName||'—')+'] '+item.field+': `'+(item.fromString||'—')+'` → `'+(item.toString||'—')+'`\n';
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('📜 Changelog — '+key).setDescription('[🔗 Abrir '+key+' no Jira](https://the-devs-tecs.atlassian.net/browse/'+key+')\n**'+ir.fields.summary+'**\n'+statusEmoji(ir.fields.status.name)+' Status: **'+ir.fields.status.name+'** · Responsável: **'+(ir.fields.assignee?.displayName||'Sem responsável')+'**').addFields({name:'📋 Histórico (últimas 15)',value:hist.substring(0,1020)||'Nenhuma mudança registrada.'}).setFooter({text:'Jira · '+key}).setTimestamp()]});
  }
  else if(commandName==='resumo-jira'){
    if(!await defer())return;
    const res=await jiraSearch('project='+JIRA_PROJECT+' AND sprint='+JIRA_SPRINT_ID+' ORDER BY status ASC','summary,status,assignee,labels,updated',100);
    const issues=res.issues||[];
    if(!issues.length){await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x888888).setTitle('Sprint vazia').setTimestamp()]});return;}
    const total=issues.length,ps={},pm={},dv=[],limP=new Date(Date.now()-JIRA_DIAS_PARADA*86400000);let par=0;
    for(const i of issues){const s=i.fields.status.name,r=i.fields.assignee?.displayName||'Sem responsável';ps[s]=(ps[s]||0)+1;pm[r]=(pm[r]||0)+1;if((i.fields.labels||[]).includes(JIRA_DEVOPS_LABEL))dv.push(i.key);if(s.includes('Andamento')&&new Date(i.fields.updated)<limP)par++;}
    const conc=ps['Concluído']||ps['Done']||0,pct=Math.round(conc/total*100),barra='█'.repeat(Math.round(pct/10))+'░'.repeat(10-Math.round(pct/10));
    let stxt='';for(const[s,n]of Object.entries(ps))stxt+=statusEmoji(s)+' **'+s+':** '+n+'\n';
    let mtxt='';for(const[m,n]of Object.entries(pm).sort((a,b)=>b[1]-a[1]))mtxt+='**'+m+':** '+n+' issue'+(n>1?'s':'')+'\n';
    let chunks=[],chunk='';for(const i of issues){const ln=statusEmoji(i.fields.status.name)+' ['+i.key+'](https://the-devs-tecs.atlassian.net/browse/'+i.key+') '+i.fields.summary.substring(0,45)+' · *'+(i.fields.assignee?.displayName||'—')+'*\n';if(chunk.length+ln.length>1020){chunks.push(chunk);chunk='';}chunk+=ln;}if(chunk)chunks.push(chunk);
    const fields=[{name:'📊 Por status',value:stxt.substring(0,1020)||'—',inline:true},{name:'👤 Por responsável',value:mtxt.substring(0,1020)||'—',inline:true},{name:'⚙️ DevOps',value:dv.length?dv.map(k=>'['+k+'](https://the-devs-tecs.atlassian.net/browse/'+k+')').join(', '):'✅ Todas concluídas ou nenhuma',inline:false}];
    chunks.slice(0,3).forEach((c,i)=>fields.push({name:i===0?'📋 Todas as issues ('+total+')':'↳ continuação',value:c,inline:false}));
    if(par>0)fields.push({name:'🚨 Issues paradas',value:'**'+par+'** issue(s) Em Andamento sem atualização há >'+JIRA_DIAS_PARADA+' dias',inline:false});
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(pct>=80?0x2E7D32:pct>=50?0xF57F17:0xB71C1C).setTitle('📌 Resumo Completo — '+JIRA_SPRINT_NAME).setDescription('**'+total+' issues** na sprint · **'+conc+' concluídas** · '+barra+' **'+pct+'%**').addFields(fields).addFields({name:'🔗 Board Jira',value:'[Ver quadro da sprint](https://the-devs-tecs.atlassian.net/jira/software/projects/SCRUM/boards/1)',inline:false}).setFooter({text:'Jira · '+JIRA_PROJECT+' · '+new Date().toLocaleString('pt-BR')}).setTimestamp()]});
  }
  else if(commandName==='issue-responsavel'){
    if(!await defer())return;
    const accountId=interaction.options.getString('membro');
    const nomeMembro=JIRA_MEMBROS.find(m=>m.accountId===accountId)?.nome||'Membro';
    const todasIssues=await getSprintIssues(null);
    const issues=(todasIssues.issues||[]).filter(i=>i.fields.assignee?.accountId===accountId);
    if(!issues.length){await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x888888).setTitle('📋 '+nomeMembro+' — Sprint atual').setDescription('Nenhuma issue atribuída a você nesta sprint.').setTimestamp()]});return;}
    const conc=issues.filter(i=>i.fields.status.name.toLowerCase().includes('conclu')||i.fields.status.name.toLowerCase().includes('done')).length;
    let txt='';for(const i of issues)txt+=statusEmoji(i.fields.status.name)+' ['+i.key+'](https://the-devs-tecs.atlassian.net/browse/'+i.key+') **'+i.fields.summary.substring(0,60)+'**'+((i.fields.labels||[]).includes(JIRA_DEVOPS_LABEL)?' ⚙️':'')+'\n  ↳ '+i.fields.status.name+' · Atualizado: '+fmtDate(i.fields.updated)+'\n';
    await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('👤 '+nomeMembro+' — '+JIRA_SPRINT_NAME).setDescription('**'+issues.length+' issues** atribuídas · **'+conc+' concluídas**\n\n'+txt.substring(0,3800)).setFooter({text:'Jira · '+JIRA_PROJECT+' · '+JIRA_BOARD_URL}).setTimestamp()]});
  }

  // ── /confluence (comando unificado) ──────────────────────────────────────
  else if(commandName==='confluence'){
    if(!await defer())return;
    const pagina = interaction.options.getString('pagina');
    if(pagina === 'confluence-list') {
      const res = await jiraProxy('confluence-list');
      const pages = res.pages || [];
      if(!pages.length){ await interaction.editReply({content:'Nenhuma página encontrada.'}); return; }
      let txt = pages.map(p=>'• ['+p.title+']('+p.url+')').join('\n');
      await interaction.editReply({embeds:[new EmbedBuilder().setColor(0x0052CC).setTitle('📂 Confluence — The Devs').setDescription(txt.substring(0,3900)).setURL('https://the-devs-tecs.atlassian.net/wiki/spaces/thedevs/overview').setFooter({text:'Confluence · The Devs'}).setTimestamp()]});
      return;
    }
    // Páginas de conteúdo — mesma lógica dos comandos individuais
    const tituloMap = {
      'confluence-userstories': '📖 User Stories',
      'confluence-requisitos':  '📋 Requisitos do Projeto',
      'confluence-regras':      '⚖️ Regras de Negócio',
      'confluence-backlog':     '📦 Backlog do Produto',
      'confluence-sprint1':     '📑 Backlog Sprint 1',
      'confluence-sprint2':     '📑 Backlog Sprint 2',
      'confluence-sprint3':     '📑 Backlog Sprint 3',
    };
    const res = await jiraProxy(pagina);
    if(res.__error){ await interaction.editReply({embeds:[new EmbedBuilder().setColor(0xB71C1C).setTitle('❌ Página não encontrada').setDescription('`'+res.__error+'`').setTimestamp()]}); return; }
    const { AttachmentBuilder } = require('discord.js');
    const md = res.markdown || 'Conteúdo não disponível.';
    const file = new AttachmentBuilder(Buffer.from(md,'utf8'), {name: pagina.replace('confluence-','')+'.md'});
    const embed = new EmbedBuilder().setColor(0x0052CC).setTitle((tituloMap[pagina]||'📄 Página')+' (v'+(res.version||'?')+')').setDescription('Documento completo em anexo (.md)\n\n'+(res.url?'[🔗 Ver no Confluence]('+res.url+')':'')).setFooter({text:'Confluence · The Devs'}).setTimestamp();
    await interaction.editReply({embeds:[embed], files:[file]});
  }

  // ── Confluence docs ───────────────────────────────────────────────────────
  else if(['user-stories','requisitos','regras-de-negocio','backlog-produto'].includes(commandName)){
    if(!await defer())return;
    const tipoMap = {
      'user-stories':      'confluence-userstories',
      'requisitos':        'confluence-requisitos',
      'regras-de-negocio': 'confluence-regras',
      'backlog-produto':   'confluence-backlog',
    };
    const tituloMap = {
      'user-stories':      '📖 User Stories',
      'requisitos':        '📋 Requisitos do Projeto',
      'regras-de-negocio': '⚖️ Regras de Negócio',
      'backlog-produto':   '📦 Backlog do Produto',
    };
    const res = await jiraProxy(tipoMap[commandName]);
    if(res.__error){
      await interaction.editReply({embeds:[new EmbedBuilder().setColor(0xB71C1C).setTitle('❌ Página não encontrada no Confluence').setDescription('`'+res.__error+'`').setTimestamp()]});
      return;
    }
    const titulo  = tituloMap[commandName];
    const md      = res.markdown || 'Conteúdo não disponível.';
    const pageUrl = res.url || '';
    const version = res.version ? ' (v'+res.version+')' : '';

    // Enviar como arquivo .md para preservar formatação completa
    const { AttachmentBuilder } = require('discord.js');
    const buf  = Buffer.from(md, 'utf8');
    const nome = commandName + '.md';
    const file = new AttachmentBuilder(buf, { name: nome });

    // Embed de anúncio com link para o Confluence
    const embed = new EmbedBuilder()
      .setColor(0x0052CC)
      .setTitle(titulo + version)
      .setDescription('Documento completo em anexo (.md)\n\n' + (pageUrl ? '[🔗 Ver página no Confluence]('+pageUrl+')' : ''))
      .setFooter({text:'Confluence · The Devs'})
      .setTimestamp();

    await interaction.editReply({ embeds: [embed], files: [file] });
  }
  else if(commandName==='ajuda'){
    await interaction.reply({embeds:[new EmbedBuilder().setColor(0x2E5FAC).setTitle('🤖 TheDevs QA Bot — Guia de Comandos').setDescription('Bot de auditoria QA DevOps para o time The-Devs · Tecsus · Fatec 4º Sem')
      .addFields(
        {name:'📋 Impedimentos',value:'`/impedimento <descrição> [tarefa]` — Registra um impedimento público\n`/impedimento-resolvido <id>` — Marca como resolvido\n`/meus-impedimentos` — Seus impedimentos da sprint\n`/impedimentos-time` — Todos os impedimentos desta semana',inline:false},
        {name:'🧹 Limpeza',value:'`/limpar-resolvidos-semana` — Remove resolvidos desta semana\n`/limpar-resolvidos-tudo` — Remove resolvidos do histórico\n`/limpar-impedimentos-semana` — Remove TUDO desta semana\n`/limpar-impedimentos-tudo` — Remove TUDO do histórico',inline:false},
        {name:'📡 Daily Scrum',value:'**Automático** — 3+ membros no canal de voz **Daily** inicia o registro\nLembrete todo dia útil às **7h** · Resumo toda **segunda-feira**',inline:false},
        {name:'📊 Jira — Sprint',value:'`/resumo-jira` — Relatório completo com todas as issues e link do board\n`/issue-responsavel <membro>` — Issues da sprint de qualquer membro\n`/backlog` — User stories aguardando sprint',inline:false},
        {name:'⚠️ Jira — Problemas',value:'`/issues-sem-responsavel` — Issues da sprint sem ninguém atribuído\n`/issues-devops` — Issues com label devops\n`/issues-paradas` — Em Andamento há +7 dias sem update',inline:false},
        {name:'🔍 Jira — Detalhes',value:'`/changelog-issue <issue>` — Histórico da issue\nAceita `SCRUM-85` ou apenas `85`',inline:false},
        {name:'📚 Confluence',value:'`/confluence` — Acessa qualquer página do Confluence via dropdown\n`/user-stories`, `/requisitos`, `/regras-de-negocio`, `/backlog-produto` — Atalhos diretos\nTodos os documentos são enviados como arquivo `.md`',inline:false},
        {name:'💡 Dicas',value:'• Issues de DevOps precisam ter a label `devops` no Jira\n• Mínimo de **3 dailys por semana** para considerar conforme\n• `/issue-responsavel` usa lista suspensa com todos os membros ativos',inline:false},
      ).setFooter({text:'QA DevOps Bot · The-Devs · Tecsus · Fatec 4º Sem'}).setTimestamp()]});
  }
});

const http=require('http');
http.createServer((req,res)=>{
  if(req.url==='/'||req.url==='/health'){res.writeHead(200);res.end('OK');return;}
  if(req.url.startsWith('/impedimentos')){const p=new URLSearchParams(req.url.split('?')[1]||''),d=loadData();res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(d[p.get('sprint')||getSprintKey()]||{}));return;}
  if(req.url.startsWith('/dailys')){const p=new URLSearchParams(req.url.split('?')[1]||''),d=loadData(),ch=p.get('semana')||getWeekKey(),dy=d[ch]?._dailys||[];res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({semana:ch,dailys:dy,total:dy.length}));return;}
  res.writeHead(404);res.end('Not found');
}).listen(process.env.PORT||3000,()=>console.log('🌐 HTTP server rodando na porta '+(process.env.PORT||3000)));

client.login(BOT_TOKEN);