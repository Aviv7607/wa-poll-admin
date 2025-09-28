# WhatsApp Poll Admin (Webhook + Admin Panel)

ברירת מחדל:
- **User:** Paz
- **Password:** Paz

## הרצה מקומית
```bash
npm install
cp .env.example .env
npm start
# http://localhost:3000/admin  (Paz / Paz)
```

## משתני סביבה לענן
- `ADMIN_USER=Paz`
- `ADMIN_PASS=Paz`
- `TZ=Asia/Jerusalem`
- `DATA_DIR=/data`  # לשמירת data.json על דיסק קבוע
- `PORT` יוגדר אוטומטית ע"י הפלטפורמה (Render/Railway)

## Webhooks
- POST /hook/poll_created  → { pollId, chatId, options[] }
- POST /hook/poll_vote     → { pollId, voterJid, optionName, ts?, voterName? }
- POST /hook/user          → { jid, name }

## שימוש
- קבע דדליין בסקר ואז בחר מנצחת → נקודות יינתנו רק למי שהצביע לאותה תשובה לפני הדדליין.
- לידרבורד מצטבר, איפוס לכולם, ייצוא Excel.
