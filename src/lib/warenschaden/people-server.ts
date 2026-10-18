// src/lib/warenschaden/people-server.ts — водители, туры и праздники для Warenschaden.
// Одна точка входа среза: те же definer-функции 258, что у жалоб (право то же — claims).
export {
  getComplaintPeople,
  getComplaintPeopleNames,
  getComplaintTours,
  orgHolidays,
  resolveDriverServer,
} from "@/lib/complaints/people-server";
