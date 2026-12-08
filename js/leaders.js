// Real leaders, used by name at the creator's request.
// Leaders change. Check each name against a current source before a demo,
// and update AS_OF when you do.
//
// Checked 2026-12-04 against Wikipedia's "List of current heads of state and
// government" plus news for recent changes: UK (Andy Burnham, PM since
// 20 July 2026, NPR), Brazil (Lula re-elected 25 Oct 2026, Al Jazeera),
// Iran (Mojtaba Khamenei, Supreme Leader since March 2026, NPR),
// Japan (Sanae Takaichi, reappointed Feb 2026).
// Left out on purpose: Israel (no government formed after the Oct 2026
// election), Spain (caretaker PM), Iran (active war).
export const AS_OF = "December 4, 2026";

// code = country code in data/world.json; bio = one plain line on who they are and what they do
export const LEADERS = [
  { code: "USA", name: "Donald Trump", title: "President",
    bio: "Runs the US government and commands its military. Businessman and former TV host; also president 2017–2021." },
  { code: "CHN", name: "Xi Jinping", title: "President",
    bio: "China's top leader: heads the Communist Party (since 2012), the state and the military." },
  { code: "RUS", name: "Vladimir Putin", title: "President",
    bio: "Russia's leader for most of the time since 2000. Former KGB officer; ordered the 2022 invasion of Ukraine." },
  { code: "IND", name: "Narendra Modi", title: "Prime Minister",
    bio: "Heads India's government (since 2014). Leader of the BJP party; former Chief Minister of Gujarat." },
  { code: "JPN", name: "Sanae Takaichi", title: "Prime Minister",
    bio: "Heads Japan's government (since October 2025). Japan's first woman prime minister; a conservative." },
  { code: "DEU", name: "Friedrich Merz", title: "Chancellor",
    bio: "Heads Germany's government (since May 2025). Leader of the center-right CDU party; former corporate lawyer." },
  { code: "FRA", name: "Emmanuel Macron", title: "President",
    bio: "France's head of state (since 2017): leads foreign policy and the military. Former investment banker." },
  { code: "GBR", name: "Andy Burnham", title: "Prime Minister",
    bio: "Heads the UK government (since July 2026). Labour politician; former Mayor of Greater Manchester." },
  { code: "ITA", name: "Giorgia Meloni", title: "Prime Minister",
    bio: "Heads Italy's government (since 2022). Italy's first woman prime minister; leads the Brothers of Italy party." },
  { code: "TUR", name: "Recep Tayyip Erdoğan", title: "President",
    bio: "Turkey's leader for over 20 years: prime minister from 2003, then president since 2014." },
  { code: "SAU", name: "Mohammed bin Salman", title: "Crown Prince and Prime Minister",
    bio: "Runs Saudi Arabia day to day for his father, King Salman. Leads Vision 2030, a plan to move the economy beyond oil." },
  { code: "CAN", name: "Mark Carney", title: "Prime Minister",
    bio: "Heads Canada's government (since March 2025). Former head of both the Bank of Canada and the Bank of England." },
  { code: "MEX", name: "Claudia Sheinbaum", title: "President",
    bio: "Mexico's first woman president (since October 2024). Climate scientist; former mayor of Mexico City." },
  { code: "BRA", name: "Luiz Inácio Lula da Silva", title: "President",
    bio: "Brazil's president 2003–2010 and again since 2023; re-elected in October 2026. Former factory worker and union leader." },
  { code: "ARG", name: "Javier Milei", title: "President",
    bio: "Argentina's president (since December 2023). Economist who promised to shrink the government and cut spending." },
  { code: "KOR", name: "Lee Jae Myung", title: "President",
    bio: "South Korea's president (since June 2025). Former human rights lawyer and governor of Gyeonggi Province." },
  { code: "UKR", name: "Volodymyr Zelenskyy", title: "President",
    bio: "Ukraine's president (since 2019), leading the country through Russia's invasion. Former comedian and actor." },
  { code: "AUS", name: "Anthony Albanese", title: "Prime Minister",
    bio: "Heads Australia's government (since 2022). Leader of the Labor Party." },
  { code: "ZAF", name: "Cyril Ramaphosa", title: "President",
    bio: "South Africa's president (since 2018). Former union leader who helped negotiate the end of apartheid; later a businessman." },
  { code: "NGA", name: "Bola Tinubu", title: "President",
    bio: "Nigeria's president (since 2023). Former governor of Lagos State, home to one of Africa's biggest cities." },
  { code: "EGY", name: "Abdel Fattah el-Sisi", title: "President",
    bio: "Egypt's president (since 2014). Former army chief who led the military's removal of President Morsi in 2013." },
  { code: "IDN", name: "Prabowo Subianto", title: "President",
    bio: "Indonesia's president (since October 2024). Former army general and defense minister." },
];
