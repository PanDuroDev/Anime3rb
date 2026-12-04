/// Normalize provider-supplied VTT and SRT payloads to browser-compatible WebVTT.
/// The declared format is required; this function does not guess or transcode other formats.
pub(crate) fn normalize_subtitle_payload(input: &str, format: &str) -> Result<String, String> {
    if input.len() > 2 * 1024 * 1024 {
        return Err("Subtitle file exceeds the 2 MiB size limit".to_owned());
    }
    let input = input
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");

    match format.trim().to_ascii_lowercase().as_str() {
        "vtt" | "text/vtt" => {
            if !input.trim_start().starts_with("WEBVTT") {
                return Err("The provider declared WebVTT but returned an invalid file".to_owned());
            }
            Ok(format!("{}\n", input.trim()))
        }
        "srt" | "subrip" | "application/x-subrip" => {
            use regex::Regex;
            let timing = Regex::new(
                r"^\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})(?:\s+.*)?$",
            )
            .map_err(|error| error.to_string())?;
            let mut converted = Vec::new();

            for block in input.split("\n\n") {
                let lines: Vec<&str> = block.lines().collect();
                let Some((index, timing_line)) = lines
                    .iter()
                    .enumerate()
                    .find(|(_, line)| timing.is_match(line))
                else {
                    continue;
                };
                let captures = timing
                    .captures(timing_line)
                    .ok_or_else(|| "Invalid SRT timestamp".to_owned())?;
                let start = captures
                    .get(1)
                    .map(|value| value.as_str().replace(',', "."))
                    .unwrap_or_default();
                let end = captures
                    .get(2)
                    .map(|value| value.as_str().replace(',', "."))
                    .unwrap_or_default();
                let text = lines
                    .iter()
                    .skip(index + 1)
                    .map(|line| line.trim())
                    .filter(|line| !line.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                if text.is_empty() {
                    continue;
                }

                converted.push(format!("{start} --> {end}\n{text}"));
                if converted.len() > 20_000 {
                    return Err("Subtitle file contains too many cues".to_owned());
                }
            }

            if converted.is_empty() {
                return Err("The provider returned no valid SRT cues".to_owned());
            }
            Ok(format!("WEBVTT\n\n{}\n", converted.join("\n\n")))
        }
        _ => Err("Unsupported subtitle format; expected VTT or SRT".to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_subtitle_payload;

    #[test]
    fn converts_srt_timestamps_to_webvtt_without_changing_caption_text() {
        let input = "1\r\n00:00:01,250 --> 00:00:02,500\r\nHello <i>there</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nSecond line";
        let output = normalize_subtitle_payload(input, "srt").expect("valid SRT converts");
        assert!(output.starts_with("WEBVTT\n\n"));
        assert!(output.contains("00:00:01.250 --> 00:00:02.500"));
        assert!(output.contains("Hello <i>there</i>"));
        assert!(output.contains("00:00:03.000 --> 00:00:04.000"));
    }

    #[test]
    fn preserves_valid_vtt_and_rejects_mislabeled_or_unsupported_tracks() {
        let input = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nCaption";
        assert_eq!(
            normalize_subtitle_payload(input, "vtt").unwrap(),
            format!("{input}\n")
        );
        assert!(normalize_subtitle_payload("not a subtitle", "vtt").is_err());
        assert!(normalize_subtitle_payload(input, "ass").is_err());
    }

    #[test]
    fn rejects_empty_srt_and_oversized_payloads() {
        assert!(normalize_subtitle_payload("1\nnot a timestamp\nCaption", "srt").is_err());
        assert!(normalize_subtitle_payload(&"x".repeat(2 * 1024 * 1024 + 1), "srt").is_err());
    }
}
