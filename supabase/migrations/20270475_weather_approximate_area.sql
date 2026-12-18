-- 20270475: OpenWeather gets an approximate area, never a person's exact position (found 2026-12-18, provider inventory).
--
-- submit_weather_request() put the caller's exact latitude/longitude in two requests to api.openweathermap.org. Weather is
-- used (and cached by the app) per ~0.1 degree area, about 7 miles, so that is all the provider needs. Rounded HERE, so every
-- installed app version is covered; Build 90 also rounds before calling. No name, account id or IP address was ever sent
-- (the database makes the call). Same signature, answer, grants and request rows. A business's own location
-- (submit_weather_dependent_policy_refreshes) is a public place and stays as is.
create or replace function public.submit_weather_request(my_lat double precision, my_lng double precision)
 returns bigint
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  api_key text;
  request_id bigint;
  forecast_id bigint;
  area_lat numeric := round(my_lat::numeric, 1);
  area_lng numeric := round(my_lng::numeric, 1);
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'openweather_api_key';

  select net.http_get(
    url := format(
      'https://api.openweathermap.org/data/2.5/weather?lat=%s&lon=%s&appid=%s&units=imperial',
      area_lat, area_lng, api_key
    )
  ) into request_id;

  -- The free-tier 5 day/3 hour forecast; cnt=8 = the next 24 hours.
  select net.http_get(
    url := format(
      'https://api.openweathermap.org/data/2.5/forecast?lat=%s&lon=%s&appid=%s&units=imperial&cnt=8',
      area_lat, area_lng, api_key
    )
  ) into forecast_id;

  insert into weather_requests (request_id, user_id, forecast_request_id)
  values (request_id, auth.uid(), forecast_id);

  return request_id;
end;
$function$;
