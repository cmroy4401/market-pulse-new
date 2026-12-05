// src/utils/timeUtils.ts

export const getISTDateObject = (): Date => {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 3600000 * 5.5); // IST Offset
};

export const isGiftNiftySessionOpen = (ist: Date): boolean => {
  const day = ist.getDay();
  const totalMinutes = ist.getHours() * 60 + ist.getMinutes();

  if (day === 0) return false;
  if (day === 6) return totalMinutes <= 165;
  if (day === 1) {
    if (totalMinutes >= 390 && totalMinutes <= 940) return true;
    if (totalMinutes >= 1005) return true;
    return false;
  }
  if (totalMinutes <= 165) return true;
  if (totalMinutes >= 390 && totalMinutes <= 940) return true;
  if (totalMinutes >= 1005) return true;
  return false;
};

export const isDomesticSessionOpen = (ist: Date): boolean => {
  const day = ist.getDay();
  if (day < 1 || day > 5) return false;
  const totalMinutes = ist.getHours() * 60 + ist.getMinutes();
  return totalMinutes >= 540 && totalMinutes <= 930; // 09:00 AM to 03:30 PM
};

export const getISTDateTime = (): string => {
  const istDate = getISTDateObject();
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];

  const dayName = days[istDate.getDay()];
  const date = istDate.getDate();
  const month = months[istDate.getMonth()];
  const year = istDate.getFullYear();

  let hours = istDate.getHours();
  const minutes = istDate.getMinutes().toString().padStart(2, '0');
  const seconds = istDate.getSeconds().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;

  return `${dayName}, ${date} ${month} ${year} · ${hours}:${minutes}:${seconds} ${ampm} IST`;
};