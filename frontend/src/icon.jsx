import React from 'react';

const paths={
  home:'M3 10 12 3l9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z',
  folder:'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  settings:'M4 7h8m5 0h3M4 17h3m5 0h8M12 4v6m-5 4v6',
  arrow:'M5 12h14m-6-6 6 6-6 6', plus:'M12 5v14M5 12h14', close:'m6 6 12 12M6 18 18 6',
  storage:'M4 14 7 5h10l3 9v5H4zm0 0h16m-5 3h2', shield:'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6zm-4 9 3 3 5-6',
  grid:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  date:'M4 6h16v15H4zM8 3v6m8-6v6M4 11h16', back:'m14 5-7 7 7 7',
  search:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  layers:'m3 8 9-5 9 5-9 5zm0 5 9 5 9-5m-18 5 9 5 9-5',
  chevron:'M9 6l6 6-6 6',
  check:'M5 12.5 9.5 17 19 7',
  upload:'M12 16V6m-4 4 4-4 4 4M5 19h14',
  panelLeft:'M4 5h16v14H4zM9 5v14',
  sparkles:'M12 3.5 13.4 8 18 9.4 13.4 11 12 15.5 10.6 11 6 9.4 10.6 8z',
  wrench:'M14.5 6.5a3.5 3.5 0 0 0-4.8 4.8L4 17l3 3 5.7-5.7a3.5 3.5 0 0 0 4.8-4.8L15 12l-3-3z',
  fileText:'M7 3h7l4 4v14H7zM14 3v4h4M9 13h6M9 17h6',
  users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8a3 3 0 0 1 0 6M22 21v-2a4 4 0 0 0-3-3.87',
  edit:'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z'
};
export function Icon({name,size=16}){return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;}
