# MEILO

Persönlicher Sprachassistent als Webseite, ohne Installation. Geöffnet wird sie in Safari auf dem iPhone:
https://mailo1709.github.io/meilo/

Kein Build-Schritt: Der Ordner wird unverändert veröffentlicht. Tests: `npm test`.

## Aktionstaste einrichten

1. In „Kurzbefehle“ einen neuen Kurzbefehl mit der Aktion „URLs öffnen“ und der Adresse oben anlegen.
2. Einstellungen → Aktionstaste → Kurzbefehl → diesen Kurzbefehl wählen.

In Safari öffnen, nicht als Home-Bildschirm-App: Dort ist die Spracherkennung unzuverlässig.

## Technische Grenzen

| Punkt | Verhalten |
|---|---|
| Start | Safari erlaubt Ton erst nach einem Tippen auf die Seite. Ohne Tippen erscheint die Antwort nur als Text |
| Bildschirm gesperrt oder Safari verlassen | Das Gespräch endet. Die Seite hält den Bildschirm nach Möglichkeit wach |
| Spracherkennung | Dienst des Browsers; Sprache kann an Apple gesendet werden |
| MEILO spricht | Mikrofon aus; Unterbrechen per Tippen |

## Sicherheit

Die Seite selbst ist öffentlich, enthält aber weder Schlüssel noch Verlauf. Beides liegt nur im Browser des iPhones,
unverschlüsselt und lesbar für alle Seiten derselben Adresse, also auch für andere Projekte unter demselben
`github.io`-Namen. Deshalb einen eigenen API-Schlüssel mit niedrigem Ausgabenlimit verwenden.

## Noch nicht implementiert

Websuche, Kalender, E-Mails, Nachrichten und Erinnerungen.
