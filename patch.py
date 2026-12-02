from pathlib import Path
p=Path('/mnt/data/roundworks-v05/roundflow-game/index.html')
s=p.read_text()
s=s.replace('    <main class="main-layout">','''    <nav class="tabbar" aria-label="Разделы игры">
      <button class="tab-button active" data-tab="overview">◉ <span>Обзор</span></button>
      <button class="tab-button" data-tab="city">▦ <span>Город</span></button>
      <button class="tab-button" data-tab="transport">▰ <span>Транспорт</span></button>
      <button class="tab-button" data-tab="upgrades">↗ <span>Развитие</span></button>
      <button class="tab-button" data-tab="stats">▤ <span>Статистика</span></button>
    </nav>
    <main class="tab-page active" id="page-overview">
    <main class="main-layout">''')
s=s.replace('    </main>\n    <footer class="site-footer">','''    </main>
    </main>
    <section class="tab-page content-page" id="page-city">
      <div class="page-heading"><div><span class="eyebrow">URBAN DEVELOPMENT</span><h1>Городская <span>инфраструктура</span></h1><p>Расширяй территорию, открывай новые входы и увеличивай пропускную способность комплекса.</p></div><div class="page-stamp">CITY / 001</div></div>
      <div class="feature-grid">
        <article class="feature-card"><div class="feature-icon">▥</div><h3>Главный комплекс</h3><p>Центральное здание с основной вращающейся дверью и зоной ожидания.</p><strong>РАБОТАЕТ</strong></article>
        <article class="feature-card"><div class="feature-icon">▦</div><h3>Северный терминал</h3><p>Дополнительный вход для распределения потока посетителей.</p><strong>ОТКРЫТ</strong></article>
        <article class="feature-card"><div class="feature-icon">▤</div><h3>Южный терминал</h3><p>Второй боковой вход. Помогает разгрузить центральную очередь.</p><strong>ОТКРЫТ</strong></article>
        <article class="feature-card locked"><div class="feature-icon">＋</div><h3>Новый квартал</h3><p>Следующий участок для расширения города и новых зданий.</p><strong>СКОРО</strong></article>
      </div>
      <div class="wide-info-card"><div><span class="eyebrow">ПЛАН РАСШИРЕНИЯ</span><h2>От комплекса к мегаполису</h2><p>Увеличивай поток посетителей, развивай транспорт и открывай новые районы по мере роста компании.</p></div><div class="city-metrics"><div><b>4</b><small>ЗДАНИЯ</small></div><div><b>3</b><small>ВХОДА</small></div><div><b>1 200</b><small>ВИЗУАЛЬНЫХ ЖИТЕЛЕЙ</small></div></div></div>
    </section>
    <section class="tab-page content-page" id="page-transport">
      <div class="page-heading"><div><span class="eyebrow">MOBILITY NETWORK</span><h1>Транспортная <span>сеть</span></h1><p>Автобусы доставляют людей к городскому комплексу, а пешеходные маршруты распределяют поток между входами.</p></div><div class="page-stamp">TRANSIT / 002</div></div>
      <div class="transport-overview"><div class="transport-number"><strong id="bus-count">2</strong><span>АВТОБУСА НА ЛИНИИ</span></div><div class="transport-number"><strong>2</strong><span>МАРШРУТА</span></div><div class="transport-number"><strong>1 200</strong><span>ПЕШЕХОДОВ В ГОРОДЕ</span></div></div>
      <div class="feature-grid"><article class="feature-card"><div class="feature-icon">▰</div><h3>Маршрут А — Центр</h3><p>Кольцевой маршрут вдоль главной улицы. Автобусы непрерывно курсируют по дороге.</p><strong class="route-live">● АКТИВЕН</strong></article><article class="feature-card"><div class="feature-icon">▰</div><h3>Маршрут B — Восток</h3><p>Подвоз пассажиров к боковым входам комплекса.</p><strong class="route-live">● АКТИВЕН</strong></article></div>
      <div class="wide-info-card"><div><span class="eyebrow">УПРАВЛЕНИЕ</span><h2>Автобусный парк</h2><p>Увеличивай скорость движения и количество транспорта для более плотного потока пассажиров.</p></div><button class="primary-button" id="add-bus-button">ДОБАВИТЬ АВТОБУС · $250</button></div>
    </section>
    <section class="tab-page content-page" id="page-upgrades"><div class="page-heading"><div><span class="eyebrow">COMPANY DEVELOPMENT</span><h1>Развитие <span>компании</span></h1><p>Покупай улучшения, автоматизируй вход и повышай прибыль.</p></div><div class="page-stamp">R&D / 003</div></div><div id="upgrade-mount"></div></section>
    <section class="tab-page content-page" id="page-stats"><div class="page-heading"><div><span class="eyebrow">COMPANY ANALYTICS</span><h1>Статистика <span>компании</span></h1><p>Основные показатели работы комплекса в реальном времени.</p></div><div class="page-stamp">DATA / 004</div></div><div class="stats-grid"><article class="stat-card"><span>ПРОПУЩЕНО ЛЮДЕЙ</span><strong id="stats-admitted">0</strong></article><article class="stat-card"><span>ТЕКУЩАЯ ОЧЕРЕДЬ</span><strong id="stats-queue">0</strong></article><article class="stat-card"><span>ДОХОД / СЕК</span><strong id="stats-income">$0.00</strong></article><article class="stat-card"><span>БАЛАНС</span><strong id="stats-money">$0</strong></article><article class="stat-card"><span>СКОРОСТЬ ПОТОКА</span><strong id="stats-rate">0.0 / сек</strong></article><article class="stat-card"><span>ЦЕЛЬ</span><strong>8,2 млрд</strong></article></div></section>
    <footer class="site-footer">''')
s=s.replace('BUILD 0.4.0','BUILD 0.5.0')
p.write_text(s)
