-- Rollback of 20270475: submit_weather_request sends the exact position to OpenWeather again (20260822's version). No data change.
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
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'openweather_api_key';

  select net.http_get(
    url := format(
      'https://api.openweathermap.org/data/2.5/weather?lat=%s&lon=%s&appid=%s&units=imperial',
      my_lat, my_lng, api_key
    )
  ) into request_id;

  -- Same key/plan as the call above -- the free-tier 5 day/3 hour
  -- forecast endpoint, not a paid subscription. cnt=8 bounds the
  -- response to the next 24 real hours (8 x 3-hour blocks), plenty for
  -- a same-day recommendation signal, smaller payload than the full
  -- 5-day default.
  select net.http_get(
    url := format(
      'https://api.openweathermap.org/data/2.5/forecast?lat=%s&lon=%s&appid=%s&units=imperial&cnt=8',
      my_lat, my_lng, api_key
    )
  ) into forecast_id;

  insert into weather_requests (request_id, user_id, forecast_request_id)
  values (request_id, auth.uid(), forecast_id);

  return request_id;
end;
$function$;
