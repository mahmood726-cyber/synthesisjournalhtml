// An R script that repeats the pooling with metafor, from the same studies, so a
// statistician or a reviewer can check the figures without trusting this
// program. It states what the program found and stops with an error if R does
// not agree to six places. Nothing in it reaches the internet except installing
// metafor, if that is missing.
import {studiesText} from './csv.js';

/** A value as the inside of an R string in double quotes */
const rString = (text) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
const digits = (x) => (Number.isFinite(x) ? Number(x.toPrecision(10)).toString() : 'NA');

/**
 * @param {object} data
 * @param {{label: string, estimate: number, lower: number, upper: number}[]} data.studies
 * @param {object} data.pooled  from poolStudies
 * @param {string} [data.title]  what is being pooled, for the first line
 * @returns {string}
 */
export function replicationScript({studies, pooled, title = 'a meta-analysis'}) {
	const ratio = pooled.scale === 'ratio';
	const heading = rString(String(title).replace(/[\r\n]+/g, ' ').slice(0, 100));
	const wanted = [['estimate', pooled.estimate], ['lower', pooled.lower], ['upper', pooled.upper], ['tau2', pooled.tau2], ['I2', pooled.I2]];
	if (pooled.predictionLower !== null) wanted.push(['pi_lower', pooled.predictionLower], ['pi_upper', pooled.predictionUpper]);
	return `# Replication of the pooled result of: ${heading.replace(/\\"/g, '"')}
# Made by the journal's meta-analysis tool, which pools with the allmeta project's routines.
# Run in R with the metafor package (install.packages("metafor") if it is missing).
library(metafor)

d <- read.csv(text = "${rString(studiesText(studies))}", stringsAsFactors = FALSE)
${ratio ? `d$yi  <- log(d$estimate)   # a ratio is pooled on the log scale
d$sei <- (log(d$upper) - log(d$lower)) / (2 * qnorm(0.975))` : `d$yi  <- d$estimate
d$sei <- (d$upper - d$lower) / (2 * qnorm(0.975))`}

# Random effects, REML for the between-study variance, Hartung-Knapp adjustment.
# metafor stops its REML search early by default (threshold 1e-5), which can leave the
# variance off in the sixth place when there are few studies; this asks for it exactly.
fit <- rma(yi = yi, sei = sei, data = d, slab = study, method = "REML", test = "knha",
           control = list(threshold = 1e-10, maxiter = 1000))
print(fit)

back <- ${ratio ? 'exp' : 'identity'}
result <- c(estimate = back(as.numeric(fit$beta)), lower = back(fit$ci.lb), upper = back(fit$ci.ub),
            tau2 = fit$tau2, I2 = fit$I2${pooled.predictionLower === null ? '' : `,
            pi_lower = back(as.numeric(fit$beta) - qt(0.975, fit$k - 1) * sqrt(fit$tau2 + fit$se^2)),
            pi_upper = back(as.numeric(fit$beta) + qt(0.975, fit$k - 1) * sqrt(fit$tau2 + fit$se^2))`})
print(round(result, 4))

# What the journal's tool found; R must agree to six places
expected <- c(${wanted.map(([name, value]) => `${name} = ${digits(value)}`).join(', ')})
stopifnot(isTRUE(all.equal(result, expected, tolerance = 1e-6)))
cat("R agrees with the journal's tool.\\n")

forest(fit${ratio ? ', atransf = exp, refline = 0' : ''}, header = TRUE)
`;
}
