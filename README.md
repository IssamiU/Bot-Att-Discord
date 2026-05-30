# TheDevs QA Bot — Discord Bot de Auditoria DevOps

Bot de acompanhamento de processos DevOps para o Discord. Registra **impedimentos dos devs** e **presenças na daily** automaticamente, com relatórios integráveis ao n8n.

---

## Funcionalidades

### Impedimentos
| Comando | Descrição |
|---|---|
| `/impedimento <descrição> [tarefa]` | Registra impedimento (público) |
| `/impedimento-resolvido <id>` | Marca como resolvido (público) |
| `/meus-impedimentos` | Seus impedimentos da sprint |
| `/impedimentos-time` | Todos os impedimentos da semana |

### Daily automática
- Bot monitora o canal de voz configurado
- Quando **3 ou mais membros** entram, registra a daily automaticamente
- Quem entrar depois é adicionado como presente
- Quem sair antes continua contado como presente
- Quando o canal esvazia, posta resumo no canal de log
- Toda **segunda às 7h**, posta resumo de presença da semana anterior

### Lembrete diário
- Segunda a sexta às 7h, posta lembrete no canal de impedimentos
- Mostra contagem de dailys e impedimentos da semana

---

## Setup

### 1. Discord Developer Portal
1. Acesse [discord.com/developers/applications](https://discord.com/developers/applications)
2. **New Application** → dê um nome
3. Vá em **Bot** → **Add Bot** → copie o **Token**
4. Em **OAuth2 → General** → copie o **Client ID**
5. Em **Bot → Privileged Gateway Intents**, ative:
   - `SERVER MEMBERS INTENT`
   - `MESSAGE CONTENT INTENT`
6. Em **OAuth2 → URL Generator**:
   - Scopes: `bot`, `applications.commands`
   - Bot Permissions: `Send Messages`, `Use Slash Commands`, `Embed Links`, `View Channels`, `Connect`
   - Copie o link e adicione o bot ao servidor

### 2. IDs necessários no Discord
Ative o **Modo Desenvolvedor**: Configurações do Discord → Avançado → Modo Desenvolvedor

| ID | Como obter |
|---|---|
| `GUILD_ID` | Clique direito no servidor → Copiar ID |
| `CLIENT_ID` | Discord Developer Portal → sua aplicação → Application ID |
| `CANAL_REMINDER` | Clique direito no canal de texto de impedimentos → Copiar ID |
| `CANAL_DAILY_VOZ` | Clique direito no canal de voz da daily → Copiar ID |
| `CANAL_DAILY_LOG` | Clique direito no canal de log de QA → Copiar ID |

### 3. Repositório e deploy no Render
1. Crie um repositório no GitHub com os arquivos `bot.js` e `package.json`
2. No [Render](https://render.com): **New → Web Service**
3. Conecte ao repositório do GitHub
4. Configure:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
5. Em **Environment Variables**, adicione:

```
BOT_TOKEN=seu_token_aqui
CLIENT_ID=seu_client_id_aqui
GUILD_ID=id_do_servidor_aqui
CANAL_REMINDER=id_canal_impedimentos_aqui
CANAL_DAILY_VOZ=id_canal_voz_daily_aqui
CANAL_DAILY_LOG=id_canal_log_qa_aqui
PORT=3000
```

### 4. UptimeRobot
Crie um monitor HTTP em [uptimerobot.com](https://uptimerobot.com) apontando para:
```
https://seu-servico.onrender.com/health
```
Intervalo: 5 minutos. Evita que o Render Free hiberne.

---

## Endpoints HTTP (integração n8n)

```
GET /health                          → "OK" (health check)
GET /impedimentos?sprint=sprint-3    → JSON com impedimentos da sprint
GET /dailys?semana=semana-2026-21    → JSON com dailys da semana
```

---

## Atualizar a cada sprint

No `bot.js`, função `getSprintKey()`, atualizar o valor retornado:
```javascript
function getSprintKey() {
  return 'sprint-4-2026'; // ← atualizar aqui
}
```

---

## Testando a daily com poucos membros

Para testar sozinho, altere temporariamente `>= 3` para `>= 1` no evento `voiceStateUpdate`, suba no Render, teste, e reverta.

---

## Estrutura do JSON de dados (`impedimentos.json`)

```json
{
  "semana-2026-21": {
    "_dailys": [
      {
        "id": "abc123",
        "data": "2026-05-20T10:00:00.000Z",
        "diaSemana": "Quarta",
        "inicio": "...",
        "fim": "...",
        "duracaoMin": 18,
        "presentes": [{ "id": "userId", "nome": "Nome Real" }],
        "ausentes":  [{ "id": "userId", "nome": "Nome Real" }],
        "totalMembros": 5
      }
    ],
    "userId": {
      "nome": "username",
      "impedimentos": [
        {
          "id": "xyz789",
          "descricao": "Descrição do impedimento",
          "tarefa": "SCRUM-91",
          "data": "2026-05-20T10:30:00.000Z",
          "resolvido": false,
          "dataResolucao": null
        }
      ]
    }
  }
}
```