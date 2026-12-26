# DDNet Demo Viewer

Смотри демки [DDNet](https://ddnet.org) прямо в браузере: **https://deklais.github.io/ddnet-demo-viewer/**

Перетащи файл `.demo` на страницу или выбери его кнопкой. На Windows демки лежат в `%APPDATA%\DDNet\demos`.
Файл читается прямо в браузере и никуда не отправляется. С ddnet.org загружаются только скины игроков, по их названиям.

*Watch DDNet `.demo` files in your browser. The file is read locally and never uploaded; only player skins are fetched from ddnet.org by name.*

## Управление

| Клавиша | Действие |
| --- | --- |
| Пробел, клик | играть / пауза |
| ← → | назад / вперёд на 5 секунд |
| , . | на один тик назад / вперёд |
| ↑ ↓ | скорость |
| P | список игроков, можно выбрать, за кем следить |
| E | показать тайлы (entities) |
| N | имена игроков |
| F, двойной клик | во весь экран |
| Колесо, + −, 0 | масштаб |
| Перетаскивание | свободная камера |

Демку можно открыть и по ссылке: `?url=https://…/run.demo`, если тот сервер разрешает скачивание с других сайтов (CORS).

## Ограничения

- Нет звука.
- Не поддерживаются демки, записанные на серверах 0.7.
- Скины, которых нет на ddnet.org, заменяются стандартным.

## Запуск у себя

Сборка не нужна, подойдёт любой статический сервер:

```
python -m http.server
```

## Лицензии

- Код: [zlib](LICENSE). Разбор демок, карт и физика написаны по исходникам [DDNet](https://github.com/ddnet/ddnet) и Teeworlds (тоже zlib).
- Графика в `data/` взята из DDNet, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Лицензии скинов: [data/skins-license.txt](data/skins-license.txt).

Неофициальный проект, не связан с командой DDNet.
