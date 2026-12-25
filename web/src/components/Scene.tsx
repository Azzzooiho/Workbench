// SPDX-License-Identifier: AGPL-3.0-or-later

/** The bench in the evening, behind the project on top. Only a drawing. */
export const Scene = () => (
  <svg className="scene" viewBox="0 0 1200 560" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="w" x2="0" y2="1">
        <stop stopColor="var(--wall2)" />
        <stop offset="1" stopColor="var(--wall)" />
      </linearGradient>
      <linearGradient id="t" x2="0" y2="1">
        <stop stopColor="var(--wood)" />
        <stop offset="1" stopColor="var(--wood2)" />
      </linearGradient>
      <radialGradient id="g">
        <stop stopColor="var(--glow)" stopOpacity=".78" />
        <stop offset=".5" stopColor="var(--glow)" stopOpacity=".22" />
        <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
      </radialGradient>
    </defs>
    <path fill="url(#w)" d="M0 0h1200v400H0z" />
    <g fill="var(--tool)" transform="translate(40 62)">
      <path d="M60 92h330v9H60zM100 101v24a9 9 0 0 0 9 9h6v92a8 8 0 0 0 16 0v-92h6a9 9 0 0 0 9-9v-24zM182 101h10v48l7 9v74a12 12 0 0 1-24 0v-74l7-9zM236 101h8v22c18 4 28 18 28 34 0 14-8 24-18 30l8 60a8 8 0 0 1-16 2l-6-52-6 52a8 8 0 0 1-16-2l8-60c-10-6-18-16-18-30 0-16 10-30 28-34zm4 40a17 17 0 1 0 .1 0zM310 101h44v10h-15v128a7 7 0 0 1-14 0V111h-15z" />
      <path d="M930 150h240v9H930zM950 150v-46h34v46zM990 150V92h22v58zM1020 150v-34h48v34zM1080 150c0-34 12-52 30-52s30 18 30 52z" />
    </g>
    <ellipse cx="770" cy="330" rx="560" ry="330" fill="url(#g)" />
    <path fill="url(#t)" d="M0 372h1200v188H0z" />
    <path d="M0 372h1200v7H0z" fill="var(--glow)" opacity=".35" />
    <path stroke="var(--wood2)" strokeWidth="2" opacity=".55" fill="none" d="M0 418h1200M0 474h1200M0 532h1200M180 379v39M690 379v39M420 418v56M980 418v56M240 474v58M800 474v58" />
    <ellipse cx="770" cy="470" rx="430" ry="92" fill="url(#g)" />
    <g transform="translate(212 34)">
      <path d="M600 -40v114" stroke="var(--tool)" strokeWidth="5" />
      <path d="M548 128c4-34 24-54 52-54s48 20 52 54z" fill="var(--accent)" />
      <path d="M548 128h104l-9 9h-86z" fill="var(--glow)" />
      <path d="M560 118c5-20 16-32 32-35" stroke="var(--glow)" strokeWidth="4" strokeLinecap="round" fill="none" opacity=".6" />
    </g>
  </svg>
)
