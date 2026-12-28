// Formations, Common Clubs, Club Constraints, and Authentic De Marke Kadro Kurma Scenarios (#15-#26 + Classics)
const fs = require('fs');
const path = require('path');

const COMP_DATA = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'competitions.json'), 'utf-8')
);

// Transfermarkt positionId reference:
// 1: GK, 2: Sweeper, 3: CB, 4: LB, 5: RB, 6: DM, 7: CM, 8: RM, 9: LM, 10: AM, 11: LW, 12: RW, 13: SS, 14: CF

const POS_ALLOWED = {
  KL:   { label: 'Kaleci', short: 'KL', line: 'gk', allowed: [1], soft: [] },
  STP:  { label: 'Stoper', short: 'STP', line: 'def', allowed: [3, 2], soft: [4, 5, 6] },
  SLB:  { label: 'Sol Bek', short: 'SLB', line: 'def', allowed: [4, 9], soft: [3, 5, 11] },
  SGB:  { label: 'Sağ Bek', short: 'SGB', line: 'def', allowed: [5, 8], soft: [3, 4, 12] },
  SLKB: { label: 'Sol Kanat Bek', short: 'SLKB', line: 'def', allowed: [4, 9, 11], soft: [3, 5, 7] },
  SGKB: { label: 'Sağ Kanat Bek', short: 'SGKB', line: 'def', allowed: [5, 8, 12], soft: [3, 4, 7] },
  '6N': { label: 'Ön Libero', short: 'DOS', line: 'mid', allowed: [6, 7], soft: [3, 10] },
  OS:   { label: 'Orta Saha', short: 'OS', line: 'mid', allowed: [6, 7, 10, 8, 9], soft: [13, 4, 5, 11, 12] },
  '10N':{ label: '10 Numara', short: '10N', line: 'mid', allowed: [10, 13, 7, 11, 12], soft: [8, 9, 14] },
  SLK:  { label: 'Sol Kanat', short: 'SLK', line: 'att', allowed: [11, 9, 13, 10], soft: [4, 12, 14, 7] },
  SGK:  { label: 'Sağ Kanat', short: 'SGK', line: 'att', allowed: [12, 8, 13, 10], soft: [5, 11, 14, 7] },
  SF:   { label: 'Santrafor', short: 'SF', line: 'att', allowed: [14, 13], soft: [11, 12, 10] },
};

// Coordinates (x: 0-100 left-to-right, y: 0-100 top-to-bottom where top=attack, bottom=GK)
const FORMATIONS = [
  {
    id: '3-5-2',
    name: '3-5-2',
    desc: 'Üçlü savunma, iki kanat bek, üç merkez ve çift forvet (Bölüm #26)',
    slots: [
      { id: 'gk',   type: 'KL',   label: 'Kaleci',         x: 50, y: 89 },
      { id: 'cb1',  type: 'STP',  label: 'Sol Stoper',     x: 24, y: 72 },
      { id: 'cb2',  type: 'STP',  label: 'Stoper',         x: 50, y: 74 },
      { id: 'cb3',  type: 'STP',  label: 'Sağ Stoper',     x: 76, y: 72 },
      { id: 'lwb',  type: 'SLKB', label: 'Sol Kanat Bek',  x: 13, y: 50 },
      { id: 'cm1',  type: 'OS',   label: 'Sol İç',         x: 33, y: 49 },
      { id: 'cm2',  type: 'OS',   label: 'Merkez OS',      x: 50, y: 53 },
      { id: 'cm3',  type: 'OS',   label: 'Sağ İç',         x: 67, y: 49 },
      { id: 'rwb',  type: 'SGKB', label: 'Sağ Kanat Bek',  x: 87, y: 50 },
      { id: 'st1',  type: 'SF',   label: 'Sol Forvet',     x: 36, y: 20 },
      { id: 'st2',  type: 'SF',   label: 'Sağ Forvet',     x: 64, y: 20 },
    ],
  },
  {
    id: '4-2-3-1',
    name: '4-2-3-1',
    desc: 'Klasik 10 numaralı modern sistem (Bölüm #25)',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'lb',   type: 'SLB', label: 'Sol Bek',      x: 15, y: 71 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 38, y: 74 },
      { id: 'cb2',  type: 'STP', label: 'Sağ Stoper',   x: 62, y: 74 },
      { id: 'rb',   type: 'SGB', label: 'Sağ Bek',      x: 85, y: 71 },
      { id: 'cm1',  type: 'OS',  label: 'Sol Merkez',   x: 36, y: 54 },
      { id: 'cm2',  type: 'OS',  label: 'Sağ Merkez',   x: 64, y: 54 },
      { id: 'lw',   type: 'SLK', label: 'Sol Kanat',    x: 18, y: 34 },
      { id: 'am',   type: '10N', label: '10 Numara',    x: 50, y: 36 },
      { id: 'rw',   type: 'SGK', label: 'Sağ Kanat',    x: 82, y: 34 },
      { id: 'st',   type: 'SF',  label: 'Santrafor',    x: 50, y: 16 },
    ],
  },
  {
    id: '4-4-2',
    name: '4-4-2',
    desc: 'Futbol klasiği: iki kanat, çift merkez, çift santrafor (Bölüm #24 & #19)',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'lb',   type: 'SLB', label: 'Sol Bek',      x: 15, y: 71 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 38, y: 74 },
      { id: 'cb2',  type: 'STP', label: 'Sağ Stoper',   x: 62, y: 74 },
      { id: 'rb',   type: 'SGB', label: 'Sağ Bek',      x: 85, y: 71 },
      { id: 'lm',   type: 'SLK', label: 'Sol Kanat',    x: 16, y: 46 },
      { id: 'cm1',  type: 'OS',  label: 'Sol Merkez',   x: 39, y: 49 },
      { id: 'cm2',  type: 'OS',  label: 'Sağ Merkez',   x: 61, y: 49 },
      { id: 'rm',   type: 'SGK', label: 'Sağ Kanat',    x: 84, y: 46 },
      { id: 'st1',  type: 'SF',  label: 'Sol Forvet',   x: 36, y: 20 },
      { id: 'st2',  type: 'SF',  label: 'Sağ Forvet',   x: 64, y: 20 },
    ],
  },
  {
    id: '3-4-3-baklava',
    name: '3-4-3 Baklava',
    desc: 'Üç stoper, elmas orta saha (6-8-8-10) ve üçlü forvet (Bölüm #23)',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 24, y: 73 },
      { id: 'cb2',  type: 'STP', label: 'Stoper',       x: 50, y: 75 },
      { id: 'cb3',  type: 'STP', label: 'Sağ Stoper',   x: 76, y: 73 },
      { id: 'dm',   type: '6N',  label: '6 Numara',     x: 50, y: 58 },
      { id: 'cm1',  type: 'OS',  label: 'Sol İç',       x: 28, y: 47 },
      { id: 'cm2',  type: 'OS',  label: 'Sağ İç',       x: 72, y: 47 },
      { id: 'am',   type: '10N', label: '10 Numara',    x: 50, y: 36 },
      { id: 'lw',   type: 'SLK', label: 'Sol Kanat',    x: 20, y: 21 },
      { id: 'st',   type: 'SF',  label: 'Santrafor',    x: 50, y: 15 },
      { id: 'rw',   type: 'SGK', label: 'Sağ Kanat',    x: 80, y: 21 },
    ],
  },
  {
    id: '4-2-4',
    name: '4-2-4',
    desc: 'Tam hücum! İki kanat + çift santrafor (Bölüm #21)',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'lb',   type: 'SLB', label: 'Sol Bek',      x: 15, y: 72 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 38, y: 74 },
      { id: 'cb2',  type: 'STP', label: 'Sağ Stoper',   x: 62, y: 74 },
      { id: 'rb',   type: 'SGB', label: 'Sağ Bek',      x: 85, y: 72 },
      { id: 'cm1',  type: 'OS',  label: 'Sol Merkez',   x: 36, y: 51 },
      { id: 'cm2',  type: 'OS',  label: 'Sağ Merkez',   x: 64, y: 51 },
      { id: 'lw',   type: 'SLK', label: 'Sol Açık',     x: 14, y: 25 },
      { id: 'st1',  type: 'SF',  label: 'Sol Forvet',   x: 38, y: 18 },
      { id: 'st2',  type: 'SF',  label: 'Sağ Forvet',   x: 62, y: 18 },
      { id: 'rw',   type: 'SGK', label: 'Sağ Açık',     x: 86, y: 25 },
    ],
  },
  {
    id: '5-3-2',
    name: '5-3-2',
    desc: 'Beşli savunma, kanatsız üç merkez, çift santrafor (Bölüm #20 & #1)',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'lb',   type: 'SLB', label: 'Sol Bek',      x: 12, y: 68 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 31, y: 74 },
      { id: 'cb2',  type: 'STP', label: 'Stoper',       x: 50, y: 76 },
      { id: 'cb3',  type: 'STP', label: 'Sağ Stoper',   x: 69, y: 74 },
      { id: 'rb',   type: 'SGB', label: 'Sağ Bek',      x: 88, y: 68 },
      { id: 'cm1',  type: 'OS',  label: 'Sol Merkez',   x: 27, y: 47 },
      { id: 'cm2',  type: 'OS',  label: 'Orta Saha',    x: 50, y: 50 },
      { id: 'cm3',  type: 'OS',  label: 'Sağ Merkez',   x: 73, y: 47 },
      { id: 'st1',  type: 'SF',  label: 'Sol Forvet',   x: 36, y: 20 },
      { id: 'st2',  type: 'SF',  label: 'Sağ Forvet',   x: 64, y: 20 },
    ],
  },
  {
    id: '4-5-1',
    name: '4-5-1',
    desc: 'Üç merkez orta saha + iki kanat, tek forvet (Bölüm #15)',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'lb',   type: 'SLB', label: 'Sol Bek',      x: 15, y: 72 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 38, y: 74 },
      { id: 'cb2',  type: 'STP', label: 'Sağ Stoper',   x: 62, y: 74 },
      { id: 'rb',   type: 'SGB', label: 'Sağ Bek',      x: 85, y: 72 },
      { id: 'lm',   type: 'SLK', label: 'Sol Kanat',    x: 14, y: 43 },
      { id: 'cm1',  type: 'OS',  label: 'Sol İç',       x: 33, y: 49 },
      { id: 'cm2',  type: 'OS',  label: 'Merkez OS',    x: 50, y: 52 },
      { id: 'cm3',  type: 'OS',  label: 'Sağ İç',       x: 67, y: 49 },
      { id: 'rm',   type: 'SGK', label: 'Sağ Kanat',    x: 86, y: 43 },
      { id: 'st',   type: 'SF',  label: 'Santrafor',    x: 50, y: 18 },
    ],
  },
  {
    id: '4-3-3',
    name: '4-3-3',
    desc: 'Klasik dörtlü savunma, üçlü orta saha, üçlü hücum',
    slots: [
      { id: 'gk',   type: 'KL',  label: 'Kaleci',       x: 50, y: 89 },
      { id: 'lb',   type: 'SLB', label: 'Sol Bek',      x: 15, y: 72 },
      { id: 'cb1',  type: 'STP', label: 'Sol Stoper',   x: 38, y: 74 },
      { id: 'cb2',  type: 'STP', label: 'Sağ Stoper',   x: 62, y: 74 },
      { id: 'rb',   type: 'SGB', label: 'Sağ Bek',      x: 85, y: 72 },
      { id: 'cm1',  type: 'OS',  label: 'Sol İç',       x: 28, y: 48 },
      { id: 'cm2',  type: 'OS',  label: 'Merkez OS',    x: 50, y: 52 },
      { id: 'cm3',  type: 'OS',  label: 'Sağ İç',       x: 72, y: 48 },
      { id: 'lw',   type: 'SLK', label: 'Sol Kanat',    x: 18, y: 23 },
      { id: 'st',   type: 'SF',  label: 'Santrafor',    x: 50, y: 16 },
      { id: 'rw',   type: 'SGK', label: 'Sağ Kanat',    x: 82, y: 23 },
    ],
  },
];

// Curated pools of great Common Clubs (Ortak Kulüp)
const COMMON_CLUBS_GENERAL = [
  { id: '11',   name: 'Arsenal FC',            countryId: 189, leagueId: 'GB1' },
  { id: '418',  name: 'Real Madrid',           countryId: 157, leagueId: 'ES1' },
  { id: '131',  name: 'FC Barcelona',          countryId: 157, leagueId: 'ES1' },
  { id: '13',   name: 'Atlético de Madrid',    countryId: 157, leagueId: 'ES1' },
  { id: '27',   name: 'FC Bayern Munich',      countryId: 40,  leagueId: 'L1'  },
  { id: '16',   name: 'Borussia Dortmund',     countryId: 40,  leagueId: 'L1'  },
  { id: '506',  name: 'Juventus FC',           countryId: 75,  leagueId: 'IT1' },
  { id: '5',    name: 'AC Milan',              countryId: 75,  leagueId: 'IT1' },
  { id: '46',   name: 'Inter Milan',           countryId: 75,  leagueId: 'IT1' },
  { id: '6195', name: 'SSC Napoli',            countryId: 75,  leagueId: 'IT1' },
  { id: '12',   name: 'AS Roma',               countryId: 75,  leagueId: 'IT1' },
  { id: '31',   name: 'Liverpool FC',          countryId: 189, leagueId: 'GB1' },
  { id: '631',  name: 'Chelsea FC',            countryId: 189, leagueId: 'GB1' },
  { id: '985',  name: 'Manchester United',     countryId: 189, leagueId: 'GB1' },
  { id: '281',  name: 'Manchester City',       countryId: 189, leagueId: 'GB1' },
  { id: '148',  name: 'Tottenham Hotspur',     countryId: 189, leagueId: 'GB1' },
  { id: '583',  name: 'Paris Saint-Germain',   countryId: 50,  leagueId: 'FR1' },
  { id: '610',  name: 'Ajax Amsterdam',        countryId: 122, leagueId: 'NL1' },
  { id: '720',  name: 'FC Porto',              countryId: 136, leagueId: 'PO1' },
  { id: '294',  name: 'SL Benfica',            countryId: 136, leagueId: 'PO1' },
  { id: '368',  name: 'Sevilla FC',            countryId: 157, leagueId: 'ES1' },
  { id: '141',  name: 'Galatasaray SK',        countryId: 174, leagueId: 'TR1' },
  { id: '36',   name: 'Fenerbahçe SK',         countryId: 174, leagueId: 'TR1' },
  { id: '114',  name: 'Beşiktaş JK',           countryId: 174, leagueId: 'TR1' },
].map(c => ({ ...c, logo: `https://img.a.transfermarkt.technology/wappen/medium/${c.id}.png` }));

const COMMON_CLUBS_NO_ENGLAND = COMMON_CLUBS_GENERAL.filter(c => c.countryId !== 189);

const COMMON_CLUBS_TURKEY = [
  { id: '6890', name: 'İstanbul Başakşehir FK', countryId: 174, leagueId: 'TR1' },
  { id: '449',  name: 'Trabzonspor',            countryId: 174, leagueId: 'TR1' },
  { id: '141',  name: 'Galatasaray SK',         countryId: 174, leagueId: 'TR1' },
  { id: '36',   name: 'Fenerbahçe SK',          countryId: 174, leagueId: 'TR1' },
  { id: '114',  name: 'Beşiktaş JK',            countryId: 174, leagueId: 'TR1' },
  { id: '2381', name: 'Sivasspor',              countryId: 174, leagueId: 'TR2' },
  { id: '20',   name: 'Bursaspor',              countryId: 174, leagueId: 'TR3' },
  { id: '1467', name: 'Göztepe',                countryId: 174, leagueId: 'TR1' },
  { id: '589',  name: 'Antalyaspor',            countryId: 174, leagueId: 'TR1' },
  { id: '820',  name: 'Gençlerbirliği SK',      countryId: 174, leagueId: 'TR1' },
  { id: '10484',name: 'Kasımpaşa',              countryId: 174, leagueId: 'TR1' },
  { id: '2293', name: 'Konyaspor',              countryId: 174, leagueId: 'TR1' },
].map(c => ({ ...c, logo: `https://img.a.transfermarkt.technology/wappen/medium/${c.id}.png` }));

// Club selection constraints
const CLUB_CONSTRAINTS = {
  free: {
    id: 'free',
    title: 'Serbest Seçim',
    desc: 'Dünyadaki herhangi bir kulübü seçebilirsiniz. Kısıtlama yok!',
    badge: 'SERBEST',
  },
  turkey_only: {
    id: 'turkey_only',
    title: 'Sadece Türkiye Kulüpleri',
    desc: 'Tüm kulüplerinizi Türkiye liglerindeki (Süper Lig, 1. Lig veya tarihi Türk kulüpleri) takımlardan seçmelisiniz.',
    badge: 'TÜRKİYE',
  },
  ucl_2025: {
    id: 'ucl_2025',
    title: '2025/26 UEFA Şampiyonlar Ligi',
    desc: 'Sadece 2025/26 sezonunda UEFA Şampiyonlar Ligi lig aşamasında yer alan 36 kulüpten seçim yapabilirsiniz.',
    badge: 'ŞAMPİYONLAR LİGİ 25/26',
    allowedClubIds: COMP_DATA.CL_2025.map(c => c.id),
    allowedClubs: COMP_DATA.CL_2025,
  },
  uel_2025: {
    id: 'uel_2025',
    title: '2025/26 UEFA Avrupa Ligi',
    desc: 'Sadece 2025/26 sezonunda UEFA Avrupa Ligi lig aşamasında yer alan 36 kulüpten seçim yapabilirsiniz.',
    badge: 'AVRUPA LİGİ 25/26',
    allowedClubIds: COMP_DATA.EL_2025.map(c => c.id),
    allowedClubs: COMP_DATA.EL_2025,
  },
  no_england: {
    id: 'no_england',
    title: 'İngiltere Kulüpleri Yasak',
    desc: 'İngiltere liglerinden hiçbir kulüp seçemezsiniz. Diğer tüm ülkeler serbest!',
    badge: 'İNGİLTERE YASAK',
  },
  one_per_league: {
    id: 'one_per_league',
    title: 'Her Ligden En Fazla 1 Kulüp',
    desc: 'Her oyuncu kendi 5 kulübünü farklı liglerden seçmek zorunda (aynı ligden iki kulüp alınamaz).',
    badge: 'HER LİGDEN 1 TAKIM',
  },
};

// Era rules
const ERA_RULES = {
  all_time: {
    id: 'all_time',
    label: 'All-Time (Tüm Zamanlar)',
    short: 'ALL-TIME',
    desc: 'Seçtiğiniz kulübün tarihinde herhangi bir dönemde forma giymiş tüm futbolcular geçerlidir.',
  },
  current_2025: {
    id: 'current_2025',
    label: 'Güncel Kadro (2025/26)',
    short: 'GÜNCEL 25/26',
    desc: 'Futbolcu 2025/26 sezonunda seçtiğiniz kulübün formasını giymiş / kadrosunda bulunmuş olmalıdır.',
  },
  retired: {
    id: 'retired',
    label: 'Emekli Futbolcular',
    short: 'EMEKLİ',
    desc: 'Seçeceğiniz futbolcular aktif futbolculuk kariyerini bitirmiş (emekli olmuş) olmalıdır.',
  },
};

// Authentic De Marke Kadro Kurma Questions
// cloudSupported: true  -> 100% verified real numbers on Render (Wikipedia EN/TR) AND local PC (Transfermarkt)
// cloudSupported: false -> Requires match-by-match Transfermarkt ceapi (auto-enabled on local PC, hidden on Render so zero "0" bugs!)
const SCENARIOS = [
  {
    id: 'nat_caps',
    pack: 'all_time',
    cloudSupported: true,
    title: 'A Milli Takım Maç Sayısı',
    question: 'Seçtiğiniz futbolcuların A Milli Takım kariyerlerinde çıktıkları toplam maç sayısı!',
    unit: 'maç',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Bölüm #26',
  },
  {
    id: 'nat_goals_all',
    pack: 'all_time',
    cloudSupported: true,
    title: 'A Milli Takım Gol Sayısı',
    question: 'Seçtiğiniz futbolcuların A Milli Takım kariyerlerinde attıkları toplam gol sayısı!',
    unit: 'gol',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'All-Time Klasik',
  },
  {
    id: 'nat_goals_retired',
    pack: 'challenge',
    cloudSupported: true,
    title: 'A Milli Takım Gol Sayısı (Emekli)',
    question: 'Kariyerini bitirmiş (emekli) futbolcuların A Milli Takımda attıkları toplam gol sayısı!',
    unit: 'gol',
    era: 'retired',
    constraints: ['one_per_league', 'free'],
    episodeRef: 'Bölüm #15',
  },
  {
    id: 'career_league_apps',
    pack: 'all_time',
    cloudSupported: true,
    title: 'Kariyer Toplam Lig Maç Sayısı',
    question: 'Futbolcuların kulüp kariyerleri boyunca liglerde çıktıkları toplam resmî maç sayısı!',
    unit: 'maç',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'All-Time Klasik',
  },
  {
    id: 'career_league_goals',
    pack: 'all_time',
    cloudSupported: true,
    title: 'Kariyer Toplam Lig Gol Sayısı',
    question: 'Futbolcuların kulüp kariyerleri boyunca liglerde attıkları toplam gol sayısı!',
    unit: 'gol',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'All-Time Klasik',
  },
  {
    id: 'career_total_goals',
    pack: 'all_time',
    cloudSupported: true,
    title: 'Kulüp Kariyeri Toplam Resmî Gol',
    question: 'Lig, kupa ve kıtasal kupalar dahil kulüp kariyerinde atılan toplam resmî gol sayısı!',
    unit: 'gol',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'All-Time Klasik',
  },
  {
    id: 'continental_apps',
    pack: 'all_time',
    cloudSupported: true,
    title: 'Kıtasal Kupalar Maç Sayısı (ŞL / Avrupa / Libertadores)',
    question: 'Şampiyonlar Ligi, Avrupa Ligi, Libertadores gibi kıtasal kulüp kupalarında çıkılan toplam maç sayısı!',
    unit: 'maç',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Avrupa & Kıta',
  },
  {
    id: 'continental_goals',
    pack: 'all_time',
    cloudSupported: true,
    title: 'Kıtasal Kupalar Gol Sayısı (ŞL / Avrupa / Libertadores)',
    question: 'Şampiyonlar Ligi, Avrupa Ligi, Libertadores gibi kıtasal kulüp kupalarında atılan toplam gol sayısı!',
    unit: 'gol',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Avrupa & Kıta',
  },
  {
    id: 'superlig_apps',
    pack: 'superlig',
    cloudSupported: true,
    title: 'Süper Lig Kariyer Maç Sayısı',
    question: 'Futbolcuların kariyerleri boyunca Türkiye Süper Ligi\'nde çıktıkları toplam maç sayısı!',
    unit: 'maç',
    era: 'all_time',
    constraints: ['turkey_only'],
    episodeRef: 'Bölüm #24',
  },
  {
    id: 'superlig_goals',
    pack: 'superlig',
    cloudSupported: true,
    title: 'Süper Lig Kariyer Gol Sayısı',
    question: 'Futbolcuların Türkiye Süper Ligi\'nde attıkları toplam gol sayısı!',
    unit: 'gol',
    era: 'all_time',
    constraints: ['turkey_only'],
    episodeRef: 'Süper Lig Özel',
  },
  {
    id: 'league_titles',
    pack: 'all_time',
    cloudSupported: true,
    title: 'Yerel Lig Şampiyonluğu Sayısı',
    question: 'Futbolcuların kariyerlerinde kazandıkları toplam üst kademe yerel lig şampiyonluğu sayısı!',
    unit: 'şampiyonluk',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Bölüm #21',
  },
  {
    id: 'lower_league_apps',
    pack: 'challenge',
    cloudSupported: true,
    title: 'Alt Liglerde Çıkılan Maç Sayısı',
    question: 'Kariyer boyunca 2., 3. ve 4. kademe alt liglerde çıkılan toplam maç sayısı!',
    unit: 'maç',
    era: 'all_time',
    constraints: ['no_england', 'free'],
    episodeRef: 'Bölüm #22',
  },
  {
    id: 'club_count',
    pack: 'challenge',
    cloudSupported: true,
    title: 'Kariyerde Oynanan Farklı Kulüp Sayısı',
    question: 'Futbolcuların profesyonel kariyerleri boyunca forma giydikleri farklı kulüp sayısı (en çok gezen kazanır)!',
    unit: 'kulüp',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Sürpriz Paket',
  },
  // --- Transfermarkt ceapi detailed scenarios (enabled on local PC, hidden on Render cloud) ---
  {
    id: 'uel_25_ga',
    pack: 'europe_25',
    cloudSupported: false,
    title: '2025/26 Avrupa Ligi Gol Katkısı',
    question: '2025/26 UEFA Avrupa Ligi sezonunda yapılan toplam gol katkısı (Gol + Asist)!',
    unit: 'G+A',
    era: 'current_2025',
    constraints: ['uel_2025'],
    episodeRef: 'Bölüm #25',
  },
  {
    id: 'ucl_25_assists',
    pack: 'europe_25',
    cloudSupported: false,
    title: '2025/26 Şampiyonlar Ligi Asist Sayısı',
    question: '2025/26 UEFA Şampiyonlar Ligi sezonunda yapılan toplam asist sayısı!',
    unit: 'asist',
    era: 'current_2025',
    constraints: ['ucl_2025'],
    episodeRef: 'Bölüm #23',
  },
  {
    id: 'max_shirt_number',
    pack: 'challenge',
    cloudSupported: false,
    title: 'Kulüp Kariyerinde En Yüksek Forma Numarası',
    question: 'Oyuncuların kulüp kariyerleri boyunca resmi maçlarda giydikleri en yüksek forma numarası!',
    unit: 'no',
    era: 'all_time',
    constraints: ['free'],
    episodeRef: 'Bölüm #20',
  },
  {
    id: 'league_2025_ga',
    pack: 'europe_25',
    cloudSupported: false,
    title: '2025 Takvim Yılı Lig Gol Katkısı',
    question: '2025 takvim yılı içerisinde sadece lig maçlarında yapılan toplam gol katkısı (Gol + Asist)!',
    unit: 'G+A',
    era: 'current_2025',
    constraints: ['one_per_league', 'free'],
    episodeRef: 'Bölüm #19',
  },
  {
    id: 'wc_starts',
    pack: 'all_time',
    cloudSupported: false,
    title: 'Dünya Kupası İlk 11 Maç Sayısı',
    question: 'FIFA Dünya Kupası finallerinde ilk 11\'de başlanan toplam maç sayısı!',
    unit: 'ilk 11',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Bölüm #18',
  },
  {
    id: 'superlig_penalties',
    pack: 'superlig',
    cloudSupported: false,
    title: 'Süper Lig Başarılı Penaltı Golleri',
    question: 'Türkiye Süper Ligi tarihinde gole çevrilen toplam penaltı sayısı!',
    unit: 'penaltı',
    era: 'all_time',
    constraints: ['turkey_only'],
    episodeRef: 'Bölüm #10',
  },
  {
    id: 'ucl_all_starts',
    pack: 'all_time',
    cloudSupported: false,
    title: 'Şampiyonlar Ligi Kariyer İlk 11 Sayısı',
    question: 'UEFA Şampiyonlar Ligi kariyerinde ilk 11\'de çıkılan toplam maç sayısı!',
    unit: 'ilk 11',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Bölüm #1',
  },
  {
    id: 'ucl_25_ga',
    pack: 'europe_25',
    cloudSupported: false,
    title: '2025/26 Şampiyonlar Ligi Gol Katkısı',
    question: '2025/26 UEFA Şampiyonlar Ligi sezonunda yapılan toplam gol katkısı (Gol + Asist)!',
    unit: 'G+A',
    era: 'current_2025',
    constraints: ['ucl_2025'],
    episodeRef: 'Özel Paket',
  },
  {
    id: 'ucl_all_ga',
    pack: 'all_time',
    cloudSupported: false,
    title: 'Şampiyonlar Ligi Kariyer Gol + Asist',
    question: 'UEFA Şampiyonlar Ligi (ve Şampiyon Kulüpler Kupası) kariyerinde yapılan toplam gol ve asist sayısı!',
    unit: 'G+A',
    era: 'all_time',
    constraints: ['free'],
    episodeRef: 'Özel Paket',
  },
  {
    id: 'career_yellow_cards',
    pack: 'challenge',
    cloudSupported: false,
    title: 'Kariyer Toplam Sarı Kart Sayısı',
    question: 'Kulüp ve milli takım kariyerinde görülen toplam sarı kart sayısı!',
    unit: 'kart',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Sürpriz Paket',
  },
  {
    id: 'career_penalties',
    pack: 'challenge',
    cloudSupported: false,
    title: 'Kariyer Başarılı Penaltı Golleri',
    question: 'Tüm resmi maçlarda gole çevrilen toplam penaltı sayısı!',
    unit: 'penaltı',
    era: 'all_time',
    constraints: ['free'],
    episodeRef: 'Sürpriz Paket',
  },
  {
    id: 'career_captain_apps',
    pack: 'challenge',
    cloudSupported: false,
    title: 'Kaptan Olarak Çıkılan Maç Sayısı',
    question: 'Resmi kulüp maçlarında kaptanlık pazubandıyla çıkılan toplam maç sayısı!',
    unit: 'maç',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Sürpriz Paket',
  },
  {
    id: 'peak_market_value',
    pack: 'all_time',
    cloudSupported: false,
    title: 'Kariyer En Yüksek Piyasa Değeri (M€)',
    question: 'Transfermarkt verilerine göre futbolcunun kariyerinde ulaştığı en yüksek piyasa değeri (Milyon €)!',
    unit: 'M€',
    era: 'all_time',
    constraints: ['free', 'one_per_league'],
    episodeRef: 'Sürpriz Paket',
  },
];

function getActiveScenarios() {
  if (process.env.NODE_ENV === 'production') {
    return SCENARIOS.filter(s => s.cloudSupported);
  }
  return SCENARIOS;
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function generateMatchConfig({
  pack = 'all',
  scenarioId = null,
  formationId = null,
  constraintId: customConstraintId = null,
  commonClub: customCommonClub = null,
  eraId: customEraId = null,
} = {}) {
  const activePool = getActiveScenarios();
  let pool = activePool;
  if (scenarioId && scenarioId !== 'random') {
    const exact = activePool.find(s => s.id === scenarioId) || SCENARIOS.find(s => s.id === scenarioId);
    if (exact) pool = [exact];
  } else if (pack && pack !== 'all') {
    const filtered = activePool.filter(s => s.pack === pack);
    if (filtered.length) pool = filtered;
  }

  const scenario = pickRandom(pool);
  const constraintId = (customConstraintId && customConstraintId !== 'random' && CLUB_CONSTRAINTS[customConstraintId])
    ? customConstraintId
    : pickRandom(scenario.constraints);
  const constraint = CLUB_CONSTRAINTS[constraintId];
  const era = (customEraId && customEraId !== 'default' && ERA_RULES[customEraId])
    ? ERA_RULES[customEraId]
    : ERA_RULES[scenario.era];
  const formation = (formationId && formationId !== 'random')
    ? (FORMATIONS.find(f => f.id === formationId) || pickRandom(FORMATIONS))
    : pickRandom(FORMATIONS);

  let commonClub;
  if (customCommonClub && customCommonClub.id && customCommonClub.name) {
    commonClub = {
      id: String(customCommonClub.id),
      name: customCommonClub.name,
      countryId: Number(customCommonClub.countryId || 0),
      leagueId: customCommonClub.leagueId || '',
      logo: customCommonClub.logo || `https://img.a.transfermarkt.technology/wappen/medium/${customCommonClub.id}.png`,
    };
  } else if (constraintId === 'ucl_2025') {
    commonClub = pickRandom(COMP_DATA.CL_2025);
  } else if (constraintId === 'uel_2025') {
    commonClub = pickRandom(COMP_DATA.EL_2025);
  } else if (constraintId === 'turkey_only') {
    commonClub = pickRandom(COMMON_CLUBS_TURKEY);
  } else if (constraintId === 'no_england') {
    commonClub = pickRandom(COMMON_CLUBS_NO_ENGLAND);
  } else {
    commonClub = pickRandom(COMMON_CLUBS_GENERAL);
  }

  return {
    commonClub,
    constraint: {
      id: constraint.id,
      title: constraint.title,
      desc: constraint.desc,
      badge: constraint.badge,
      allowedClubIds: constraint.allowedClubIds || null,
    },
    formation,
    scenario,
    era,
  };
}

module.exports = {
  COMP_DATA,
  POS_ALLOWED,
  FORMATIONS,
  CLUB_CONSTRAINTS,
  ERA_RULES,
  SCENARIOS,
  getActiveScenarios,
  generateMatchConfig,
};
