<img src="site/img/logo.svg" align="right" width="140" alt="IATI Results Lens logo">

# IATI Results Lens

A web page that turns the results in an organisation's [IATI](https://iatistandard.org) file into a readable overview. Users pick a programme, projects and a year, and can download the figures as CSV or Excel.

This repository is set up for the Netherlands Enterprise Agency (RVO), which publishes two IATI files:

- [RVO projects](https://projects.rvo.nl/opendata/iati.xml), refreshed daily.
- [CBI and Responsible Business Conduct](https://aidstream.s3.us-west-2.amazonaws.com/xml/rvo-activities.xml), an older file from August 2025. A copy is kept in `sources/` in case it goes offline.

## How it works

Every day a GitHub Action downloads the IATI files, converts them to `site/data/results.json` and publishes the `site` folder on GitHub Pages. The conversion is needed because browsers may not read the source files directly from another website, and because they are large.

If a download fails, a file is invalid, or more than half of its activities have disappeared, the run stops and the published site stays as it was.

## Publish it

1. Create a repository on GitHub and push this folder to its `main` branch.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. In **Actions**, open **Update and publish** and choose **Run workflow**.

GitHub pauses scheduled runs in public repositories after 60 days without activity. The page shows the date of the source data; if it falls behind, start the workflow by hand.

## Use it for another organisation

Fork the repository, edit `config.json`, and run the workflow.

| Setting | Meaning |
|---|---|
| `organisation` | Name shown on the page |
| `sources` | One or more IATI activity files, with a `name` and `url`. If an activity is in several files, the first file is used |
| `sources` > `addAcrossYears` | `false` for a file that reports yearly levels, such as jobs in that year. Projects with several figures are then left out of totals across years |
| `sources` > `fallback` | Optional stored copy, used when the download fails |
| `language` | Preferred language for titles and comments |
| `programmeHierarchy` | `hierarchy` value of activities that are programmes. Use `null` to treat every top-level activity with children as a programme |
| `respectAggregationStatus` | `false` also adds up results that the publisher marks as unsuitable for aggregation |
| `maxYearsAhead` | Periods ending later than this many years from now count as errors |
| `disaggregation` | Title endings, as type > name shown > spellings. For titles such as "People trained - Female" |

Formal IATI `<dimension>` elements are used automatically. The workflow log lists title endings that are not in `disaggregation` yet; until they are added, they stay part of the indicator title.

If you change organisation, delete `site/data/results.json` first. Otherwise a much smaller file is refused as a suspected error.

## Counting rules

- A result counts in the year in which its reporting period **ends**.
- Results are treated as new in each period and are added up. Projects that report running totals will look too high.
- Projects in the CBI file report yearly levels. If one has several figures for an indicator, they are left out of the total and target across years. The yearly columns do include them.
- Percentages, descriptions and results marked as unsuitable for aggregation are not added up, but shown per project.
- Disaggregations are never added to each other, and a missing total is not calculated.
- A blank value is "not reported", not zero.
- Several entries for the same project, indicator and period are added up.
- The target adds up all targets in the years shown. Some projects record their whole-project target in the first period.
- Periods with an unlikely end year are left out and listed at the bottom of the page.

The rules are in `site/js/aggregate.js`; reading and cleaning the source is in `scripts/build_data.py`.

## Work on it locally

Python 3.9 or newer is enough. There is no build step.

```
python scripts/build_data.py                    # or: --input first.xml second.xml
python -m unittest discover -s tests
python -m http.server
```

Then open <http://localhost:8000/site/> for the page and <http://localhost:8000/tests/js/> for the JavaScript tests. With Node installed, `node --test tests/js/cases.test.mjs` runs the same tests.
