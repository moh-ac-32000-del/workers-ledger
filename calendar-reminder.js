const ZONE='Europe/Istanbul';
const pad=value=>String(value).padStart(2,'0');
const localParts=(date=new Date())=>{
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  return Object.fromEntries(parts.filter(part=>part.type!=='literal').map(part=>[part.type,Number(part.value)]));
};
const addDay=(year,month,day)=>{
  const next=new Date(Date.UTC(year,month-1,day+1));
  return [next.getUTCFullYear(),next.getUTCMonth()+1,next.getUTCDate()];
};
const escapeText=value=>String(value).replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
const utcStamp=date=>date.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
export function nextReminderStart(time='21:00',now=new Date()){
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('invalid-time');
  const [hour,minute]=time.split(':').map(Number),p=localParts(now);
  const future=p.hour<hour||p.hour===hour&&p.minute<minute;
  const [year,month,day]=future?[p.year,p.month,p.day]:addDay(p.year,p.month,p.day);
  return `${year}${pad(month)}${pad(day)}T${pad(hour)}${pad(minute)}00`;
}
export function createBackupReminderIcs({intervalDays=3,time='21:00',title='Workers Ledger — export an off-device backup',description='Export the latest Workers Ledger backup and save a copy outside this device.',now=new Date(),uid}={}){
  if(![1,3].includes(intervalDays))throw Error('invalid-interval');
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('invalid-time');
  const stamp=utcStamp(now),start=nextReminderStart(time,now);
  const eventUid=uid??`workers-ledger-backup-${crypto.randomUUID()}@workers-ledger`;
  const lines=[
    'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Workers Ledger//Backup Reminder//AR','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-TIMEZONE:Europe/Istanbul',
    'BEGIN:VTIMEZONE','TZID:Europe/Istanbul','X-LIC-LOCATION:Europe/Istanbul',
    'BEGIN:STANDARD','TZOFFSETFROM:+0300','TZOFFSETTO:+0300','TZNAME:TRT','DTSTART:19700101T000000','END:STANDARD','END:VTIMEZONE',
    'BEGIN:VEVENT',`UID:${eventUid}`,`DTSTAMP:${stamp}`,`DTSTART;TZID=Europe/Istanbul:${start}`,'DURATION:PT15M',
    `RRULE:FREQ=DAILY;INTERVAL=${intervalDays}`,`SUMMARY:${escapeText(title)}`,`DESCRIPTION:${escapeText(description)}`,'STATUS:CONFIRMED','TRANSP:TRANSPARENT',
    'BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:PT0M',`DESCRIPTION:${escapeText(title)}`,'END:VALARM','END:VEVENT','END:VCALENDAR'
  ];
  return lines.join('\\r\\n')+'\\r\\n';
}
